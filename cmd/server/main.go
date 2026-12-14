package main

import (
	"context"
	"database/sql"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/ccrosby96/Connect-The-Stars/internal/api"
	"github.com/ccrosby96/Connect-The-Stars/internal/tmdb"
	_ "github.com/jackc/pgx/v5/stdlib"
)

func main() {
	databaseURL := os.Getenv("DATABASE_URL")
	if databaseURL == "" {
		databaseURL = "postgres://localhost:5432/connect_the_stars?sslmode=disable"
	}

	db, err := sql.Open("pgx", databaseURL)
	if err != nil {
		log.Fatalf("open database: %v", err)
	}
	defer db.Close()
	db.SetMaxOpenConns(10)
	db.SetMaxIdleConns(5)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		log.Fatalf("connect to database: %v", err)
	}

	tmdbClient := tmdb.NewClient(
		os.Getenv("TMDB_API_READ_ACCESS_TOKEN"),
		os.Getenv("TMDB_API_KEY"),
	)
	app := api.NewServer(db, tmdbClient)

	addr := "127.0.0.1:8080"
	if port := os.Getenv("PORT"); port != "" {
		addr = "127.0.0.1:" + port
	}

	log.Printf("API listening on %s", addr)
	if err := http.ListenAndServe(addr, app.Handler()); err != nil {
		log.Fatal(err)
	}
}
