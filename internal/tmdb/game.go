package tmdb

import (
	"context"
	"net/url"
	"strconv"
)

type GameResult struct {
	ID          int     `json:"id"`
	MediaType   string  `json:"media_type"`
	Name        string  `json:"name"`
	Title       string  `json:"title"`
	ReleaseDate string  `json:"release_date"`
	ProfilePath *string `json:"profile_path"`
	PosterPath  *string `json:"poster_path"`
	Adult       bool    `json:"adult"`
	Video       bool    `json:"video"`
}

func (c *Client) SearchGame(ctx context.Context, query string, peopleOnly bool) ([]GameResult, error) {
	path := "/search/multi"
	if peopleOnly {
		path = "/search/person"
	}
	var response struct {
		Results []GameResult `json:"results"`
	}
	err := c.get(ctx, path, url.Values{"query": {query}, "language": {"en-US"}, "include_adult": {"false"}}, &response)
	return response.Results, err
}

type Person struct {
	ID           int     `json:"id"`
	Name         string  `json:"name"`
	ProfilePath  *string `json:"profile_path"`
	MovieCredits Credits `json:"movie_credits"`
}

// In person movie credits each cast entry's ID refers to a movie.
func (c *Client) GetPersonWithMovieCredits(ctx context.Context, id int) (Person, error) {
	var person Person
	err := c.get(ctx, "/person/"+strconv.Itoa(id), url.Values{"append_to_response": {"movie_credits"}, "language": {"en-US"}}, &person)
	return person, err
}
