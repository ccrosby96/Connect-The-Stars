package main

import (
	"context"
	"database/sql"
	"errors"
	"flag"
	"fmt"
	"log"
	"math"
	"net"
	"os"
	"strings"
	"time"

	"github.com/ccrosby96/Connect-The-Stars/internal/catalog"
	"github.com/ccrosby96/Connect-The-Stars/internal/tmdb"
	_ "github.com/jackc/pgx/v5/stdlib"
)

type limiter struct {
	interval time.Duration
	next     time.Time
}

func (l *limiter) wait(ctx context.Context) error {
	now := time.Now()
	if l.next.Before(now) {
		l.next = now
	}
	wait := time.Until(l.next)
	l.next = l.next.Add(l.interval)
	if wait <= 0 {
		return nil
	}
	t := time.NewTimer(wait)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}
func (l *limiter) backoff(d time.Duration) {
	until := time.Now().Add(d)
	if until.After(l.next) {
		l.next = until
	}
}

func main() {
	currentYear := time.Now().Year()
	fromYear := flag.Int("from-year", currentYear-100, "first release year to discover")
	toYear := flag.Int("to-year", currentYear, "last release year to discover")
	rps := flag.Float64("rps", 3, "maximum TMDB requests per second (max 10)")
	maxMovies := flag.Int("max-movies", 0, "maximum new queue entries and imports for this run (0 = unlimited)")
	discoverOnly := flag.Bool("discover-only", false, "enqueue discover results without importing details")
	skipDiscovery := flag.Bool("skip-discovery", false, "process the existing import queue without discovery")
	flag.Parse()
	if *fromYear < 1870 || *toYear < *fromYear || *toYear > currentYear+1 {
		log.Fatal("invalid year range")
	}
	if *rps <= 0 || *rps > 10 {
		log.Fatal("-rps must be greater than 0 and no more than 10")
	}
	if *maxMovies < 0 || (*discoverOnly && *skipDiscovery) {
		log.Fatal("invalid -max-movies or incompatible discovery flags")
	}

	dsn := strings.TrimSpace(os.Getenv("DATABASE_URL"))
	if dsn == "" {
		dsn = "postgres://localhost:5432/connect_the_stars?sslmode=disable"
	}
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		log.Fatalf("open database: %v", err)
	}
	defer db.Close()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	pingCtx, pingCancel := context.WithTimeout(ctx, 10*time.Second)
	defer pingCancel()
	if err := db.PingContext(pingCtx); err != nil {
		log.Fatalf("connect database: %v", err)
	}
	client := tmdb.NewClient(os.Getenv("TMDB_API_READ_ACCESS_TOKEN"), os.Getenv("TMDB_API_KEY"))
	lim := &limiter{interval: time.Duration(float64(time.Second) / *rps)}
	if !*skipDiscovery {
		added, err := discover(ctx, db, client, lim, *fromYear, *toYear, *maxMovies)
		if err != nil {
			log.Fatalf("discovery failed: %v", err)
		}
		log.Printf("discovery finished; %d new movies queued", added)
	}
	if *discoverOnly {
		return
	}
	processed, failed, err := processQueue(ctx, db, client, lim, *maxMovies)
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("import run finished; imported=%d failed=%d", processed, failed)
}

func tmdbCall[T any](ctx context.Context, lim *limiter, call func() (T, error)) (T, error) {
	var zero T
	var last error
	for attempt := 0; attempt < 5; attempt++ {
		if err := lim.wait(ctx); err != nil {
			return zero, err
		}
		v, err := call()
		if err == nil {
			return v, nil
		}
		last = err
		var upstream *tmdb.UpstreamError
		if errors.As(err, &upstream) {
			if upstream.StatusCode == 401 || upstream.StatusCode == 403 {
				return zero, err
			}
			if upstream.StatusCode == 404 {
				return zero, err
			}
			if upstream.StatusCode == 429 {
				d := upstream.RetryAfter
				if d <= 0 {
					d = time.Second * time.Duration(1<<attempt)
				}
				lim.backoff(d)
				log.Printf("TMDB rate limited; waiting %s before retry", d)
			} else if upstream.StatusCode >= 500 {
				d := time.Second * time.Duration(1<<attempt)
				lim.backoff(d)
			} else {
				return zero, err
			}
		} else {
			var netErr net.Error
			if !errors.As(err, &netErr) && !strings.Contains(err.Error(), "request TMDB") {
				return zero, err
			}
			d := time.Second * time.Duration(1<<attempt)
			lim.backoff(d)
		}
	}
	return zero, last
}

func discover(ctx context.Context, db *sql.DB, c *tmdb.Client, l *limiter, fromYear, toYear, maxNew int) (int, error) {
	newCount := 0
	for y := fromYear; y <= toYear; y++ {
		start := fmt.Sprintf("%04d-01-01", y)
		end := fmt.Sprintf("%04d-12-31", y)
		if y == time.Now().Year() {
			end = time.Now().Format("2006-01-02")
		}
		stop, err := discoverRange(ctx, db, c, l, start, end, maxNew, &newCount)
		if err != nil {
			return newCount, err
		}
		if stop {
			return newCount, nil
		}
	}
	return newCount, nil
}
func discoverRange(ctx context.Context, db *sql.DB, c *tmdb.Client, l *limiter, start, end string, maxNew int, newCount *int) (bool, error) {
	page, err := tmdbCall(ctx, l, func() (tmdb.DiscoverMoviePage, error) { return c.DiscoverMoviesByDate(ctx, start, end, 1) })
	if err != nil {
		return false, fmt.Errorf("discover %s through %s: %w", start, end, err)
	}
	if page.TotalPages >= 500 {
		t0, e0 := time.Parse("2006-01-02", start)
		t1, e1 := time.Parse("2006-01-02", end)
		if e0 != nil || e1 != nil {
			return false, fmt.Errorf("bad date range %s through %s", start, end)
		}
		if !t0.Before(t1) {
			return false, fmt.Errorf("TMDB page cap reached for single day %s (%d pages)", start, page.TotalPages)
		}
		mid := t0.AddDate(0, 0, int(t1.Sub(t0).Hours()/48))
		leftEnd := mid.Format("2006-01-02")
		rightStart := mid.AddDate(0, 0, 1).Format("2006-01-02")
		stop, err := discoverRange(ctx, db, c, l, start, leftEnd, maxNew, newCount)
		if err != nil || stop {
			return stop, err
		}
		return discoverRange(ctx, db, c, l, rightStart, end, maxNew, newCount)
	}
	totalPages := page.TotalPages
	if totalPages < 1 {
		totalPages = 1
	}
	for p := 1; p <= totalPages; p++ {
		cur := page
		if p > 1 {
			cur, err = tmdbCall(ctx, l, func() (tmdb.DiscoverMoviePage, error) { return c.DiscoverMoviesByDate(ctx, start, end, p) })
			if err != nil {
				return false, fmt.Errorf("discover %s through %s page %d: %w", start, end, p, err)
			}
		}
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			return false, err
		}
		for _, item := range cur.Results {
			res, e := tx.ExecContext(ctx, `INSERT INTO movie_import_queue(movie_id,status) VALUES($1,'pending') ON CONFLICT(movie_id) DO NOTHING`, item.ID)
			if e != nil {
				tx.Rollback()
				return false, fmt.Errorf("queue movie %d: %w", item.ID, e)
			}
			n, _ := res.RowsAffected()
			*newCount += int(n)
			if maxNew > 0 && *newCount >= maxNew {
				break
			}
		}
		if err := tx.Commit(); err != nil {
			return false, err
		}
		log.Printf("discovered %s through %s, page %d/%d; new queued=%d", start, end, p, totalPages, *newCount)
		if maxNew > 0 && *newCount >= maxNew {
			return true, nil
		}
	}
	return false, nil
}
func processQueue(ctx context.Context, db *sql.DB, c *tmdb.Client, l *limiter, max int) (int, int, error) {
	processed, failed := 0, 0
	for max == 0 || processed+failed < max {
		var id, attempts int
		err := db.QueryRowContext(ctx, `SELECT movie_id,attempts FROM movie_import_queue WHERE status='pending' OR (status='failed' AND next_attempt_at<=NOW()) ORDER BY next_attempt_at,movie_id LIMIT 1`).Scan(&id, &attempts)
		if errors.Is(err, sql.ErrNoRows) {
			break
		}
		if err != nil {
			return processed, failed, fmt.Errorf("read import queue: %w", err)
		}
		movie, err := tmdbCall(ctx, l, func() (tmdb.Movie, error) { return c.GetMovieWithCredits(ctx, id) })
		if err != nil {
			var upstream *tmdb.UpstreamError
			if errors.As(err, &upstream) && (upstream.StatusCode == 401 || upstream.StatusCode == 403) {
				return processed, failed, fmt.Errorf("TMDB credentials rejected; queue item %d remains retryable", id)
			}
			if errors.As(err, &upstream) && upstream.StatusCode == 404 {
				_, e := db.ExecContext(ctx, `UPDATE movie_import_queue SET status='unavailable',attempts=attempts+1,last_error=$2,next_attempt_at=NOW()+interval '100 years',updated_at=NOW() WHERE movie_id=$1`, id, "TMDB movie not found")
				if e != nil {
					return processed, failed, e
				}
				failed++
				continue
			}
			backoff := time.Minute * time.Duration(math.Pow(2, float64(min(attempts, 10))))
			_, e := db.ExecContext(ctx, `UPDATE movie_import_queue SET status='failed',attempts=attempts+1,last_error=$2,next_attempt_at=NOW()+($3 * interval '1 second'),updated_at=NOW() WHERE movie_id=$1`, id, truncate(err.Error(), 1000), int(backoff.Seconds()))
			if e != nil {
				return processed, failed, e
			}
			failed++
			log.Printf("movie %d failed; retry scheduled in %s: %v", id, backoff, err)
			continue
		}
		if movie.Adult || movie.Video {
			_, e := db.ExecContext(ctx, `UPDATE movie_import_queue SET status='unavailable',attempts=attempts+1,last_error='excluded adult/video item',next_attempt_at=NOW()+interval '100 years',updated_at=NOW() WHERE movie_id=$1`, id)
			if e != nil {
				return processed, failed, e
			}
			failed++
			continue
		}
		if _, err := catalog.SaveMovie(ctx, db, movie); err != nil {
			return processed, failed, fmt.Errorf("save movie %d: %w", id, err)
		}
		processed++
		if processed%25 == 0 {
			log.Printf("imported %d movies", processed)
		}
	}
	return processed, failed, nil
}
func truncate(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}
