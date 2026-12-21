package api

import (
	"encoding/json"
	"io"
	"log"
	"net/http"
	"regexp"
	"slices"
	"strings"

	"github.com/ccrosby96/Connect-The-Stars/internal/tmdb"
)

type gameNode struct {
	ID          int     `json:"id"`
	Type        string  `json:"type"`
	Name        string  `json:"name,omitempty"`
	Title       string  `json:"title,omitempty"`
	ReleaseDate string  `json:"releaseDate,omitempty"`
	ProfilePath *string `json:"profilePath,omitempty"`
	PosterPath  *string `json:"posterPath,omitempty"`
}

func (s *Server) gameSearch(peopleOnly bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := strings.TrimSpace(r.URL.Query().Get("q"))
		if n := len([]rune(q)); n < 2 || n > 120 {
			writeJSON(w, 400, errorResponse{"q must contain 2 to 120 characters"})
			return
		}
		results, err := s.tmdb.SearchGame(r.Context(), q, peopleOnly)
		if err != nil {
			writeTMDBError(w, err)
			return
		}
		nodes := []gameNode{}
		for _, v := range results {
			if v.ID <= 0 || v.Adult || v.Video {
				continue
			}
			switch {
			case (peopleOnly || v.MediaType == "person") && v.Name != "":
				nodes = append(nodes, gameNode{ID: v.ID, Type: "actor", Name: v.Name, ProfilePath: v.ProfilePath})
			case !peopleOnly && v.MediaType == "movie" && v.Title != "":
				nodes = append(nodes, gameNode{ID: v.ID, Type: "movie", Title: v.Title, ReleaseDate: v.ReleaseDate, PosterPath: v.PosterPath})
			}
			if len(nodes) == 6 {
				break
			}
		}
		if len(nodes) == 0 && len([]rune(q)) >= 3 {
			nodes, err = fuzzySearch(r.Context(), s.db, q, peopleOnly)
			if err != nil {
				if r.Context().Err() != nil {
					return
				}
				log.Printf("game search fallback: %v", err)
				writeJSON(w, 503, errorResponse{"spelling suggestions temporarily unavailable"})
				return
			}
		}
		writeJSON(w, 200, map[string]any{"results": nodes})
	}
}

type gameEdge struct {
	ActorID   int    `json:"actorId"`
	MovieID   int    `json:"movieId"`
	Character string `json:"character"`
}

func readMove(w http.ResponseWriter, r *http.Request, body any, id *int, ids *[]int) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10))
	dec.DisallowUnknownFields()
	if dec.Decode(body) != nil || dec.Decode(new(any)) != io.EOF || *id <= 0 || *ids == nil || slices.ContainsFunc(*ids, func(i int) bool { return i <= 0 }) {
		writeJSON(w, 400, errorResponse{"expected a positive candidate ID and an array of positive board IDs"})
		return false
	}
	return true
}

func (s *Server) movieMove(w http.ResponseWriter, r *http.Request) {
	var req struct {
		MovieID  int   `json:"movieId"`
		ActorIDs []int `json:"actorIds"`
	}
	if !readMove(w, r, &req, &req.MovieID, &req.ActorIDs) {
		return
	}
	m, err := s.tmdb.GetMovieWithCredits(r.Context(), req.MovieID)
	if err != nil {
		writeTMDBError(w, err)
		return
	}
	if m.ID != req.MovieID || m.Title == "" {
		writeJSON(w, 502, errorResponse{"invalid TMDB movie response"})
		return
	}
	node := gameNode{ID: m.ID, Type: "movie", Title: m.Title, PosterPath: m.PosterPath, ReleaseDate: m.ReleaseDate}
	writeMove(w, node, req.ActorIDs, m.Credits.Cast)
}

func (s *Server) actorMove(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ActorID  int   `json:"actorId"`
		MovieIDs []int `json:"movieIds"`
	}
	if !readMove(w, r, &req, &req.ActorID, &req.MovieIDs) {
		return
	}
	p, err := s.tmdb.GetPersonWithMovieCredits(r.Context(), req.ActorID)
	if err != nil {
		writeTMDBError(w, err)
		return
	}
	if p.ID != req.ActorID || p.Name == "" {
		writeJSON(w, 502, errorResponse{"invalid TMDB person response"})
		return
	}
	node := gameNode{ID: p.ID, Type: "actor", Name: p.Name, ProfilePath: p.ProfilePath}
	writeMove(w, node, req.MovieIDs, p.MovieCredits.Cast)
}

// TMDB labels archival and self appearances in the character text.
var excludedRole = regexp.MustCompile(`(?i)archive footage|^(self|himself|herself|themselves)\b`)

func writeMove(w http.ResponseWriter, node gameNode, ids []int, cast []tmdb.CastMember) {
	if cast == nil {
		writeJSON(w, 502, errorResponse{"missing TMDB credits"})
		return
	}
	roles := make(map[int][]string, len(ids))
	for _, id := range ids {
		roles[id] = nil
	}
	var order []int
	for _, credit := range cast {
		names, onBoard := roles[credit.ID]
		role := strings.TrimSpace(credit.Character)
		if !onBoard || excludedRole.MatchString(role) {
			continue
		}
		if names == nil {
			order = append(order, credit.ID)
			names = []string{}
		}
		if role != "" && !slices.Contains(names, role) {
			names = append(names, role)
		}
		roles[credit.ID] = names
	}
	edges := make([]gameEdge, 0, len(order))
	for _, id := range order {
		actor, movie := id, node.ID
		if node.Type == "actor" {
			actor, movie = movie, actor
		}
		edges = append(edges, gameEdge{actor, movie, strings.Join(roles[id], " / ")})
	}
	writeJSON(w, 200, map[string]any{"node": node, "connections": edges})
}
