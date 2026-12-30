
# ResQ-Reach

ResQ-Reach is a full-stack disaster response and relief management platform for citizens, government officials, rescue-center staff, and camp managers.

## Key Features

- Submit and privately track emergency assistance requests
- Assign, accept, progress, and resolve incidents across role-based dashboards
- Manage relief camps, bed capacity, stock, occupancy, and checkout notices
- Request shelter and register walk-in guests
- Explore nearby camps and route estimates on an interactive map
- Share authorized real-time incident updates through WebSockets
- Access first-aid guidance and emergency call controls
- Support multilingual citizen-facing interfaces

## Website Glimpses

### Government Dashboard

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/phase-05.4/desktop.png" alt="Government dashboard overview on desktop" />
      <br />
      <strong>Desktop Overview</strong>
    </td>
    <td width="50%" align="center">
      <img src="docs/phase-05.4/desktop-drawer.png" alt="Government incident details on desktop" />
      <br />
      <strong>Desktop Incident Details</strong>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/phase-05.4/tablet.png" alt="Government dashboard overview on tablet" />
      <br />
      <strong>Tablet Overview</strong>
    </td>
    <td width="50%" align="center">
      <img src="docs/phase-05.4/tablet-drawer.png" alt="Government incident details on tablet" />
      <br />
      <strong>Tablet Incident Details</strong>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/phase-05.4/phone.png" alt="Government dashboard overview on phone" />
      <br />
      <strong>Mobile Overview</strong>
    </td>
    <td width="50%" align="center">
      <img src="docs/phase-05.4/phone-drawer.png" alt="Government incident details on phone" />
      <br />
      <strong>Mobile Incident Details</strong>
    </td>
  </tr>
</table>

## Technology Stack

| Area | Technology |
| --- | --- |
| Frontend | React 18, TypeScript, Vite, Leaflet |
| Backend | Node.js, Express |
| Database | MongoDB with Mongoose |
| Real-time | WebSockets (`ws`) |
| Authentication | JWT and role-based authorization |

## Repository Structure

```text
ResQ-Reach/
├── frontend/           # React and Vite web application
├── backend/            # Express API, MongoDB models, and WebSocket server
├── docs/               # Implementation and verification documentation
└── README.md
```

## Prerequisites

- Node.js 20.19 or newer
- npm
- MongoDB 8 recommended for local development

## Local Setup

### 1. Configure the backend

```powershell
Copy-Item backend\.env.example backend\.env
```

Update `backend/.env`, especially:

- `MONGODB_URI`
- `JWT_SECRET`
- `CORS_ORIGIN`
- Optional Twilio, Firebase, OpenStreetMap, or routing values

Generate a strong JWT secret with:

```powershell
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

Never commit `.env` or `.env.local` files.

### 2. Install dependencies

```powershell
cd backend
npm install
cd ..\frontend
npm install
cd ..
```

### 3. Start MongoDB

Use a local MongoDB instance or MongoDB Atlas. For the default local configuration, MongoDB should be available at:

```text
mongodb://localhost:27017/emergency_relief
```

### 4. Seed optional demo data

From the `backend` directory:

```powershell
npm run seed
```

### 5. Start the backend

From the `backend` directory:

```powershell
npm run dev
```

The API is available at `http://localhost:5000`. Health status is available at `http://localhost:5000/api/health`.

### 6. Start the frontend

Open another terminal in the `frontend` directory:

```powershell
npm run dev
```

The frontend is available at `http://localhost:3000`.

## Environment Variables

The backend template is in [backend/.env.example](backend/.env.example). Add frontend overrides to `frontend/.env.local` when needed:

```text
VITE_API_BASE_URL=/api
```

## Testing and Validation

Backend tests:

```powershell
cd backend
npm test
```

Frontend production build:

```powershell
cd frontend
npm run build
```

## Main Workflows

1. A citizen submits an SOS and tracks it by ID or account.
2. A government officer acknowledges and assigns an eligible verified responder.
3. The rescue-center user accepts or returns the assignment.
4. The responder records travel, arrival, assistance, handoff, or resolution.
5. Government and citizen dashboards receive WebSocket updates and refresh from MongoDB.
6. Shelter staff manage reservations, occupancy, guest records, supplies, and departures.

For the detailed operations architecture, API contract, synchronization behavior, and verification evidence, see [docs/phase-05.4.md](docs/phase-05.4.md).

## API Overview

The backend exposes the API under `/api`, including:

- `/api/auth`
- `/api/emergency-requests`
- `/api/shelter-requests`
- `/api/camps`
- `/api/guests`
- `/api/operations`
- `/api/notifications`
- `/api/health`
- `/ws`

## Security Notes

- Do not use placeholder JWT secrets in production.
- Keep MongoDB credentials, Twilio credentials, Firebase keys, and test passwords outside source control.
- Review CORS origins and rate limits before deployment.
- Configure HTTPS and trusted routing providers for production environments.

## Contributing

1. Create a feature branch.
2. Make focused changes.
3. Run the backend tests and frontend build.
4. Submit a pull request with a clear summary and verification steps.

