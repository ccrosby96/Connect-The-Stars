package api

import (
	"database/sql"
	"os"
	"testing"

	_ "github.com/jackc/pgx/v5/stdlib"
)

func TestFuzzySearch(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set TEST_DATABASE_URL to a PostgreSQL database with pg_trgm")
	}
	db, err := sql.Open("pgx", url)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	// Session-local fixtures shadow the real catalog.
	_, err = db.Exec(`
 CREATE TEMP TABLE actors(tmdb_id int,name text,profile_path text,popularity numeric);
 CREATE TEMP TABLE movies(tmdb_id int,title text,poster_path text,release_date date,popularity numeric,is_adult boolean);
 INSERT INTO pg_temp.actors VALUES (1,'Timothée Chalamet',NULL,10);
 INSERT INTO pg_temp.movies VALUES (1,'Interstellar','/poster','2014-11-07',10,false),(2,'Intersteller',NULL,NULL,20,true);`)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		q     string
		setup bool
		want  string
	}{
		{"Timothe Chalamay", true, "Timothée Chalamet"},
		{"Timothe Chalamay", false, "Timothée Chalamet"},
		{"Intersteller", true, ""},
		{"Intersteller", false, "Interstellar"},
		{"zzzzxqkq", false, ""},
	} {
		nodes, err := fuzzySearch(t.Context(), db, tc.q, tc.setup)
		if err != nil {
			t.Fatal(err)
		}
		if tc.want == "" && len(nodes) == 0 {
			continue
		}
		if len(nodes) != 1 || nodes[0].Name+nodes[0].Title != tc.want {
			t.Errorf("%+v: got %+v", tc, nodes)
		}
	}
}
