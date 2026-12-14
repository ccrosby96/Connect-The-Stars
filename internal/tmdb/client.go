package tmdb

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

var ErrMissingCredentials = errors.New("TMDB credentials are not configured")

type UpstreamError struct {
	StatusCode int
	Message    string
}

func (e *UpstreamError) Error() string {
	return fmt.Sprintf("TMDB returned HTTP %d: %s", e.StatusCode, e.Message)
}

type Client struct {
	readAccessToken string
	apiKey          string
	httpClient      *http.Client
}

func NewClient(readAccessToken, apiKey string) *Client {
	return &Client{
		readAccessToken: strings.TrimSpace(readAccessToken),
		apiKey:          strings.TrimSpace(apiKey),
		httpClient:      &http.Client{Timeout: 20 * time.Second},
	}
}

type SearchResult struct {
	ID            int     `json:"id"`
	Title         string  `json:"title"`
	OriginalTitle string  `json:"original_title"`
	ReleaseDate   string  `json:"release_date"`
	Overview      string  `json:"overview"`
	PosterPath    *string `json:"poster_path"`
	OriginalLang  string  `json:"original_language"`
	Popularity    float64 `json:"popularity"`
	Adult         bool    `json:"adult"`
}

type searchResponse struct {
	Results []SearchResult `json:"results"`
}

func (c *Client) SearchMovies(ctx context.Context, query string) ([]SearchResult, error) {
	params := url.Values{
		"query":         {query},
		"include_adult": {"false"},
		"language":      {"en-US"},
	}
	var response searchResponse
	if err := c.get(ctx, "/search/movie", params, &response); err != nil {
		return nil, err
	}
	return response.Results, nil
}

type Movie struct {
	ID            int     `json:"id"`
	Title         string  `json:"title"`
	OriginalTitle string  `json:"original_title"`
	ReleaseDate   string  `json:"release_date"`
	OriginalLang  string  `json:"original_language"`
	Overview      string  `json:"overview"`
	PosterPath    *string `json:"poster_path"`
	Popularity    float64 `json:"popularity"`
	Adult         bool    `json:"adult"`
	Video         bool    `json:"video"`
	Credits       Credits `json:"credits"`
}

type Credits struct {
	Cast []CastMember `json:"cast"`
}

type CastMember struct {
	ID                 int     `json:"id"`
	Name               string  `json:"name"`
	OriginalName       string  `json:"original_name"`
	ProfilePath        *string `json:"profile_path"`
	KnownForDepartment string  `json:"known_for_department"`
	Popularity         float64 `json:"popularity"`
	Character          string  `json:"character"`
	Order              int     `json:"order"`
}

func (c *Client) GetMovieWithCredits(ctx context.Context, movieID int) (Movie, error) {
	params := url.Values{
		"append_to_response": {"credits"},
		"language":           {"en-US"},
	}
	var movie Movie
	path := "/movie/" + strconv.Itoa(movieID)
	if err := c.get(ctx, path, params, &movie); err != nil {
		return Movie{}, err
	}
	return movie, nil
}

func (c *Client) get(ctx context.Context, path string, params url.Values, dst any) error {
	if c.readAccessToken == "" && c.apiKey == "" {
		return ErrMissingCredentials
	}

	u := url.URL{
		Scheme: "https",
		Host:   "api.themoviedb.org",
		Path:   "/3" + path,
	}
	query := u.Query()
	for key, values := range params {
		for _, value := range values {
			query.Add(key, value)
		}
	}
	if c.readAccessToken == "" {
		query.Set("api_key", c.apiKey)
	}
	u.RawQuery = query.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return fmt.Errorf("create TMDB request: %w", err)
	}
	req.Header.Set("Accept", "application/json")
	if c.readAccessToken != "" {
		req.Header.Set("Authorization", "Bearer "+c.readAccessToken)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("request TMDB: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		var body struct {
			StatusMessage string `json:"status_message"`
		}
		_ = json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&body)
		if body.StatusMessage == "" {
			body.StatusMessage = http.StatusText(resp.StatusCode)
		}
		return &UpstreamError{StatusCode: resp.StatusCode, Message: body.StatusMessage}
	}

	if err := json.NewDecoder(resp.Body).Decode(dst); err != nil {
		return fmt.Errorf("decode TMDB response: %w", err)
	}
	return nil
}
