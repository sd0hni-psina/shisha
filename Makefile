# Local .env feeds every target. Values must not contain `#` or `$`: make reads them before the shell does.
-include .env
export

DATABASE_URL ?= postgres://hookah:hookah@localhost:5432/hookah?sslmode=disable
TEST_DATABASE_URL ?= $(DATABASE_URL)
E2E_DATABASE_URL ?= postgres://hookah:hookah@localhost:5432/hookah_e2e?sslmode=disable
STAFF ?= Ерлан
GOLANGCI_IMAGE := golangci/golangci-lint:v2.13.2

.DEFAULT_GOAL := help

.PHONY: help db-up db-down migrate seed seed-reset token api web \
	test test-go test-web lint lint-go lint-web typecheck build e2e e2e-db

help: ## Show this list
	@grep -E '^[a-zA-Z0-9_-]+:.*## ' $(firstword $(MAKEFILE_LIST)) | \
		awk 'BEGIN {FS = ":.*## "} {printf "  %-12s %s\n", $$1, $$2}'

db-up: ## Start Postgres in Docker and wait until it is healthy
	docker compose up -d --wait postgres

db-down: ## Stop the compose stack, keep the data volume
	docker compose down

migrate: ## Apply migrations to DATABASE_URL
	cd server && go run ./cmd/api migrate

seed: ## Fill an empty database with the mockup data
	cd server && go run ./cmd/api seed

seed-reset: ## Wipe and refill the database with the mockup data
	cd server && go run ./cmd/api seed -reset

token: ## Print an access token for STAFF (default Ерлан) to call the API from a terminal
	@cd server && go run ./cmd/api devtoken -staff "$(STAFF)"

api: ## Run the API server on the host
	cd server && go run ./cmd/api

web: ## Run the Vite dev server on all interfaces
	cd web && npm run dev

test: test-go test-web ## Run Go and web unit tests

test-go: ## Run Go tests with the race detector against TEST_DATABASE_URL
	cd server && TEST_DATABASE_URL="$(TEST_DATABASE_URL)" go test ./... -race

test-web: ## Run vitest once
	cd web && npm run test

lint: lint-go lint-web ## Run all linters

lint-go: ## Run go vet and golangci-lint (pinned Docker image)
	cd server && go vet ./...
	docker run --rm \
		-v "$(CURDIR)":/app -w /app/server \
		-v shisha-go-mod:/go/pkg/mod \
		-v shisha-golangci-cache:/root/.cache \
		$(GOLANGCI_IMAGE) golangci-lint run ./...

lint-web: typecheck ## Typecheck and run eslint on the web app
	cd web && npm run lint

typecheck: ## Typecheck the app and the service worker
	cd web && npm run typecheck

build: ## Build the PWA into web/dist and the API binary into server/bin/api
	cd web && npm run build
	cd server && go build -o bin/api ./cmd/api

e2e-db: ## Create the hookah_e2e database in the compose Postgres if it is missing
	@docker compose exec -T postgres psql -U hookah -tAc "select 1 from pg_database where datname = 'hookah_e2e'" | grep -q 1 || \
		docker compose exec -T postgres createdb -U hookah hookah_e2e

e2e: e2e-db ## Run Playwright against a production build and a seeded API on :8090
	cd web && E2E_DATABASE_URL="$(E2E_DATABASE_URL)" npm run e2e
