# EcoSort: Backend API

Express and MongoDB REST API for the Smart Waste Collection & Recycling Platform. It verifies Better Auth JWTs, enforces roles, calculates fees, handles Stripe payments, recycling records, notifications, image uploads, statistics and the AI assistant.

- Live API: `<add backend URL>`
- Frontend: see `../frontend/README.md`

## Tech stack

Node.js, Express, Mongoose (MongoDB), jose (JWT verification), Stripe, Cloudinary and Multer, Google Gemini API.

## Requirements

- Node.js 20 or newer (tested with Node 22)
- MongoDB (Atlas or local)
- Optional keys: Stripe (test mode), Gemini, Cloudinary

## Setup

```bash
cd backend
npm install
```

Create `.env` (copy `.env.example`):

```
PORT=5000
MONGODB_URI=mongodb://127.0.0.1:27017/ecosort
CLIENT_URL=http://localhost:3000
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
```

- `MONGODB_URI` must be **exactly the same** as in the frontend. For Atlas, end it with the database name, e.g. `...mongodb.net/ecosort?retryWrites=true&w=majority`.
- `CLIENT_URL` is the frontend address, with **no trailing slash**. It is used for CORS, JWT issuer checks and Stripe return links.
- `STRIPE_SECRET_KEY` must be a **secret** test key starting with `sk_test_`. A `pk_` key will not work.
- Without Gemini or Cloudinary keys the rest of the API still works. Only the assistant and image upload fail.
- Restart the server after changing `.env`.

## Run

```bash
npm run seed    # once: sample categories (Plastic, Paper, Glass, Metal) and one area
npm start       # http://localhost:5000
```

Do not run `seed` twice. Categories have unique names, so the second run will fail.

## Security and business rules

- Every private route checks the `Authorization: Bearer <token>` header against the frontend's JWKS, then checks the role.
- Deactivated operators are blocked on every request.
- Customers and operators only access their own requests (ownership is part of every query).
- Prices are read from the database, never trusted from the browser. The final fee is `sum(actualKg x savedPrice)`, calculated on the server.
- Status changes use conditional updates, so invalid transitions are rejected.
- A payment becomes `PAID` only after the server verifies the Stripe session (amount and currency checked). It is safe to process the same transaction twice. A request can only be paid once, and failed or cancelled payments can be retried.
- Recycling weights must add up to the collected weight.
- Uploads: jpg, png or webp, 2 MB maximum.

## Request statuses

`REQUESTED` → `APPROVED` → `SCHEDULED` → `COLLECTED`/`AWAITING_PAYMENT` → `PAID` → `COMPLETED`. Alternatives: `REJECTED`, `CANCELLED`. Payment status is separate: `UNPAID`, `PENDING`, `PAID`, `FAILED`.

## API overview (all paths start with `/api`)

| Area | Endpoints |
|---|---|
| Public | `GET /categories`, `GET /areas` |
| Any logged-in user | `GET /notifications`, `PATCH /notifications/read`, `POST /upload` |
| Customer | `POST /requests`, `GET /requests`, `GET /requests/:id`, `PATCH /requests/:id/cancel`, `POST /ai/chat` |
| Payments (customer) | `POST /payments/checkout/:id`, `GET /payments/verify/:sessionId`, `GET /payments` |
| Stripe | `POST /stripe/webhook` |
| Operator | `GET /operator/requests`, `GET /operator/requests/:id`, `PATCH .../schedule`, `PATCH .../collect`, `PATCH .../recycle`, `PATCH .../complete`, `GET /operator/centers` |
| Admin: data | `categories`, `areas`, `centers` under `/admin/...` (list, create, update, delete) |
| Admin: requests | `GET /admin/requests` (search, status, payment, sort, page), `PATCH /admin/requests/:id/assign`, `/reject`, `/cancel` |
| Admin: operators | `GET`, `PATCH`, `DELETE /admin/operators` |
| Admin: stats | `GET /admin/stats` (MongoDB aggregation) |

## Stripe webhook (optional locally)

Payments are also verified when the customer returns to the site. To catch payments even if the browser is closed:

```bash
stripe listen --forward-to localhost:5000/api/stripe/webhook
```

Put the printed `whsec_...` into `STRIPE_WEBHOOK_SECRET`. Test card: `4242 4242 4242 4242`, any future date, any CVC. In production create a webhook for `checkout.session.completed` and `checkout.session.expired`.

## Deployment (Render)

- Root directory: `backend`
- Build command: `npm install`, start command: `node src/server.js`
- Add all `.env` variables (not `PORT`) and set `CLIENT_URL=https://<your-vercel-domain>`
- Atlas: add a database user and allow the server's IP under Network Access.

## Folder structure

```
src/server.js     app setup, auth middleware, categories, areas, requests, operator and admin routes
src/models.js     Category, Area, Center, Pickup
src/payments.js   Stripe checkout, verification, webhook, payment history
src/notify.js     notifications model and helpers
src/stats.js      aggregation pipelines for the admin dashboard
src/ai.js         Gemini assistant endpoint
src/upload.js     Cloudinary image upload
src/seed.js       sample data
```
