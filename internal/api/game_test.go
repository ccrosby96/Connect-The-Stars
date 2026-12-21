package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/ccrosby96/Connect-The-Stars/internal/tmdb"
)

type gameTransport func(*http.Request) (*http.Response, error)

func (f gameTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestGameRoutes(t *testing.T) {
	old := http.DefaultTransport
	t.Cleanup(func() { http.DefaultTransport = old })
	handler := NewServer(nil, tmdb.NewClient("test", "")).Handler()
	const movie = `{"id":4,"title":"Orbit","credits":{"cast":[{"id":1,"character":"Pilot"},{"id":2,"character":"Self"},{"id":1,"character":"Captain"},{"id":3,"character":"Sam (voice)"},{"id":5,"character":"Joe (archive footage)"},{"id":7}]}}`
	const person = `{"id":1,"name":"Maya","movie_credits":{"cast":[{"id":4,"character":"Pilot"},{"id":9}],"crew":[{"id":2}]}}`
	for _, tc := range []struct {
		route, body, path, appendKey, fixture string
		status                                int
		want                                  string
	}{
		{"actors/search?q=Ma", "", "search/person", "", `{"results":[{"id":1,"name":"Maya"}]}`, 200, `{"results":[{"id":1,"name":"Maya","type":"actor"}]}`},
		{"search?q=Ma", "", "search/multi", "", `{"results":[{"media_type":"tv","id":6},{"media_type":"person","id":1,"name":"Maya"},{"media_type":"movie","id":1,"title":"Mars"}]}`, 200, `{"results":[{"type":"actor","id":1,"name":"Maya"},{"type":"movie","id":1,"title":"Mars"}]}`},
		{"moves/movie", `{"movieId":4,"actorIds":[1,1,2,3,5]}`, "movie/4", "credits", movie, 200, `{"node":{"id":4,"type":"movie","title":"Orbit"},"connections":[{"movieId":4,"actorId":1,"character":"Pilot / Captain"},{"movieId":4,"actorId":3,"character":"Sam (voice)"}]}`},
		{"moves/actor", `{"actorId":1,"movieIds":[2,4,9]}`, "person/1", "movie_credits", person, 200, `{"node":{"id":1,"type":"actor","name":"Maya"},"connections":[{"actorId":1,"movieId":4,"character":"Pilot"},{"actorId":1,"movieId":9,"character":""}]}`},
		{"moves/actor", `{"actorId":1,"movieIds":[2]}`, "person/1", "movie_credits", person, 200, `{"node":{"id":1,"type":"actor","name":"Maya"},"connections":[]}`},
		{"moves/actor", `{"actorId":1,"movieIds":[]}`, "person/1", "movie_credits", `{"id":1,"name":"Maya"}`, 502, ""},
		{"search?q=M", "", "", "", "", 400, ""},
		{"moves/movie", `{"movieId":4,"actorIds":[-1]}`, "", "", "", 400, ""},
		{"moves/actor", `{"actorId":1}`, "", "", "", 400, ""},
	} {
		t.Run(tc.route, func(t *testing.T) {
			calls := 0
			http.DefaultTransport = gameTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if r.URL.Path != "/3/"+tc.path || r.URL.Query().Get("append_to_response") != tc.appendKey {
					t.Fatalf("unexpected request %v", r.URL)
				}
				if tc.body == "" && r.URL.Query().Get("query") != "Ma" {
					t.Fatal("missing search query")
				}
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(tc.fixture))}, nil
			})
			method := "GET"
			if tc.body != "" {
				method = "POST"
			}
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, httptest.NewRequest(method, "/api/game/"+tc.route, strings.NewReader(tc.body)))
			expected := 1
			if tc.path == "" {
				expected = 0
			}
			if calls != expected || w.Code != tc.status {
				t.Fatalf("calls=%d status=%d body=%s", calls, w.Code, w.Body)
			}
			if tc.want != "" {
				var got, want any
				if json.Unmarshal(w.Body.Bytes(), &got) != nil || json.Unmarshal([]byte(tc.want), &want) != nil || !reflect.DeepEqual(got, want) {
					t.Fatalf("got %s want %s", w.Body, tc.want)
				}
			}
		})
	}
}
