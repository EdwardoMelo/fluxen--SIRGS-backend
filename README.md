# Fluxen Backend

Express API for Fluxen equipment telemetry, users, and metrics.

## Screenshot

TODO: add a screenshot or API overview image if you want one on the repo page.

## Features

- User registration and login with JWT
- Equipment, metrics, and equipment log records
- Docker Compose setup with MySQL and phpMyAdmin

## Tech Stack

- Node.js, Express 4, TypeScript
- Prisma 5 with MySQL
- JWT, bcrypt
- Docker Compose

## Getting Started

Local development:

```bash
npm install
npm run dev
```

Docker:

```bash
docker-compose up --build
```

Create a `.env` file with `PORT` and `DATABASE_URL`. The code also reads `JWT_SECRET`. The Compose file starts MySQL on the `db` service and the app on port 3000.

Build with `npm run build`, then `npm start`.

## Project Status

This API serves `fluxen--SIRGS-frontend`.
