// Package migrations embeds the goose SQL migrations so the api binary applies them without files on disk.
package migrations

import "embed"

// FS holds every migration file at its root, the layout goose expects.
//
//go:embed *.sql
var FS embed.FS
