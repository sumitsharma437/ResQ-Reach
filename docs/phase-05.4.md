# ResQ-Reach Government Portal · Phase 05.4

The officer starts at [Government Overview](http://localhost:3000/government/dashboard?section=overview). The four counts open filtered records. The map and priority queue share one data response. The tables below them show current operations, reported shortages and recent changes. Historical charts load only in Analytics.

[Desktop overview](phase-05.4/desktop.png) · [Desktop incident](phase-05.4/desktop-drawer.png) · [Tablet overview](phase-05.4/tablet.png) · [Tablet incident](phase-05.4/tablet-drawer.png) · [Phone overview](phase-05.4/phone.png) · [Phone incident](phase-05.4/phone-drawer.png)

All six captures show fictional training records on a real basemap. The site was built and tested locally. No production records, accounts or indexes were migrated.

## Audit and implementation sequence

The existing React dashboards used separate views of Express, Mongoose and `ws` data. The role names remain `Public`, `Government` and `Relief_Staff`. A camp manager is a relief staff member linked by the camp's `manager` field. A rescue team is represented by a verified staff account. There is no separate crew roster or shift schedule.

| Finding | What changed |
| --- | --- |
| Eleven navigation entries split related tasks, and the landing page repeated counts and charts. | Consolidated eight destinations in the existing dashboard. Shared spacing, type, color, focus and surface styles support desktop and collapsed layouts. Moved notifications and the officer menu into the header. |
| Automatic routing could assign before an officer reviewed the request. The roster gave little context for that decision. | Introduced server eligibility and state checks, explicit acknowledgement, manual assignment, response and progress. Updated citizen and staff displays together. |
| The operational map rebuilt markers and gave limited help selecting a team. | Reused Leaflet clustering, updated changed markers by ID and connected selection to the queue and details. Removed manual team placement from the operational workflow. Existing reports remain stored. |
| The overview ran historical work over all incidents. Recent activity needed a full scan. | Measured the original API and query plans, moved filtering ahead of aggregation, split bounded activity reads from the counts and added indexes. |
| Separate refresh paths could refetch the same data or apply old replies. A legacy mock provider was mounted on the app. | Shared WebSocket listeners and coalesced reloads, guarded request revisions and removed the unused provider and mock inbox fallback from the active app. Kept React hooks, Express, MongoDB and the existing mapping packages. |
| A build alone could miss cross-role failures. | Exercised HTTP, sockets and four browser contexts against disposable databases, inspected captures and repeated the measurements. |

## Navigation and map controls

Use `/government/dashboard?section=` followed by the section key. The selected section, active navigation, breadcrumbs, detail IDs and camp tabs survive a reload. Browser back and forward restore these views. Map pan, layer choices, temporary filters and local pin selections are session UI state.

| Section | Key | Main work |
| --- | --- | --- |
| Overview | `overview` | Open pending or assigned work, eligible teams and available beds at verified open camps. |
| Operations Map | `map` | Review the queue and coordinate a response. Add `&request=<requestId>` to reopen a specific incident. |
| SOS & Incidents | `requests` | Search, filter and page through requests. Starts with active incidents. Choose a closed status for history. |
| Rescue Teams | `teams` | Review qualifications, verification, active status and workload. |
| Relief Camps | `camps` | Switch between Directory, Inventory, Shelter requests and Checkout notices. |
| Alerts | `alerts` | View publications. Officers with global authority can review and confirm publication or retraction. The bell opens the personal inbox. |
| Analytics | `reports` | Inspect historical volume, status, arrival times and camp capacity. |
| Settings | `settings` | Verify the signed-in profile and change appearance. Sign out through the officer menu. |

1. **Find an incident.** Select a priority row to highlight its pin. Use Review or Open map for details. The full map fits active incidents or the operational area. With no records or region it shows a national view of India. It never requests the officer's GPS.
2. **Narrow the area.** Use the incident search, urgency and status filters. Enter a place or `latitude, longitude` to move the map. Pan or zoom, select **Search this view**, and use **Clear bounds** to remove that filter. Use the crosshair to fit visible records, the frame to fit active incidents, and Escape to exit full screen.
3. **Read the map.** Expand clusters and use **Layers & legend** to switch unassigned, assigned and active incidents, available and busy teams, verified camps, shortages or verified hazards. Red marks critical incidents. A dashed border flags a stale position. Use **Queue** on phones. **Map help** reopens the dismissible guide.
4. **Decide.** Open a pin or queue entry to check the report, citizen contact if supplied, affected people, coordinates, accuracy, time and history. Acknowledge it. Review qualifications, location source, freshness and distance. Select an eligible team and confirm the assignment. The team must accept. A pending assignment can be reassigned. Escalation requires a reason and sets critical priority. Opening external directions requires confirmation because the destination is shared with Google Maps.
5. **Inspect resources.** Team pins show a reported base or explicitly shared position, current work and an eligibility check for acknowledged incidents. Camp pins show occupied, reserved and free beds, inventory, power, shortages, contact and update times. The incident drawer lists up to five verified open camps with beds within 50 km. A camp suggestion does not reserve a bed. Record a hazard only with a verification source, center and radius. Close it when the report no longer applies.

## Incident rules and data protection

`PENDING → ACKNOWLEDGED → ASSIGNED → ACCEPTED → EN_ROUTE → ARRIVED → IN_PROGRESS → RESOLVED`

MongoDB retains `submitted` for pending records and lowercase statuses for compatibility. API views expose the corresponding uppercase `state`. Decline releases the team and returns the case to acknowledged. Rejection is explicit and can be reopened by a government acknowledgement. The requester can cancel until arrival, including an unconfirmed or rejected request. Resolved and cancelled cases are terminal. Only the assigned responder can accept, decline and record progress. Resolution requires an outcome and a handoff requires a note.

* Recommendations require a verified active account, a relevant skill, a matching jurisdiction and no active work. Medical needs a medical qualification, flood and trapped need rescue, food and shelter need relief, and other accepts relief or rescue. Workload and eligibility are checked again on assignment. No automatic dispatch occurs.
* Available teams are ranked by freshness, straight-line distance from the nearest verified open managed base, then name. A base older than 24 hours is flagged. A team with no base remains reviewable with unknown distance and no fabricated pin. A citizen's camp preference stays on the record.
* If `OSRM_URL` is explicitly configured, the server can send incident and base coordinates to that provider for up to three fresh candidates in parallel with a 1.8 second timeout. Use a trusted routing endpoint. Otherwise the UI shows distance alone. Travel times are estimates. No route has been verified for hazards.
* GPS sharing is opt-in for an accepted active assignment. A single fix is marked stale after five minutes and excluded by the API at 15 minutes. Revocation or leaving active work removes it. The server also unsets expired fixes on its minute maintenance cycle. The citizen tracker never receives the team fix. Public camp events carry a camp ID, action and time.
* Staff authorization rechecks the current role and optional `operationalRegion` in MongoDB. An administrator can provision `{code, west, east, south, north}` on staff accounts. Bounds are longitude and latitude in degrees. Scoped officers see operational records inside their bounds and teams with a matching code. The incident must also lie inside the team's bounds. Scoped accounts cannot publish or retract platform-wide notices. **Existing accounts with no region keep their global access.** Profile addresses do not grant jurisdiction.
* Mongoose optimistic version checks protect concurrent changes to a request. A sparse unique assignment slot prevents two new active assignments for one team. Existing assignments are checked separately for compatibility. Reassignments require the expected update time. State, action, actor, team and time are saved together. Model guards reject history rewrites in the normal save and update paths. This is application-level append-only history. A privileged raw database client could still modify it.
* The API verifies signed tokens, separates authenticated staff dashboard reads from actions, applies per-endpoint limits and returns private, non-cacheable responses. `RATE_LIMIT_STAFF_READS` defaults to 600 reads in the configured window. SOS submissions also have a five-per-15-minute IP limit. The map and compact queue omit citizen contact. No live dispatch, emergency calls, SMS or public alerts were made during verification.

## APIs and synchronization

All paths below have the `/api` prefix. The [operations routes](../backend/routes/operationsRoutes.js), [incident routes](../backend/routes/emergencyRequestRoutes.js) and [state policy](../backend/services/emergencyRequestPolicy.js) define the server contract.

| Method and path | Purpose |
| --- | --- |
| `GET /operations/summary?view=overview` | Active counts, availability, recent work, shortages and activity. Omit `view` for historical reporting with `from`, `to` and optional `camp`. |
| `GET /operations/map`, `GET /operations/search?q=…` | Scoped layers, optional west/south/east/north bounds and incident `focus`. Search finds requests, camps and staff. |
| `POST /operations/map/reports`, `PATCH /operations/map/reports/:id/close` | Create a sourced area report or close one with an audit entry. |
| `POST /emergency-requests`, `GET /emergency-requests/mine`, `GET /emergency-requests/assigned`, `GET /emergency-requests/:id/track` | Submit, list the user's requests, list assigned work or track by ownership or valid tracking secret. Submission uses `Idempotency-Key` and `X-Tracking-Token`. |
| `GET /emergency-requests` | Page with `status=active`, `pending`, `operations` or a stored status. Supports compact projection, search and distance filters. Use `requestId` with `recommendations=true` for one drawer response. |
| `GET /emergency-requests/:id/recommendations` | Standalone eligibility check from a team pin. |
| `POST /emergency-requests/:id/…` | `acknowledge`, `assign` with `responderId` and `expectedUpdatedAt`, `escalate` with reason, `reject`, `respond` with accept or decline, and requester `cancel`. |
| `PATCH /emergency-requests/:id/progress`, `PUT` or `DELETE /emergency-requests/:id/team-location` | Record progress and outcome, share one authorized fix or revoke it. |
| `GET /emergency-requests/responders`, `PATCH /emergency-requests/responders/:id/verification` | Page and filter the roster by availability, name or ID, then verify or update qualifications. |
| `GET /notifications?view=unread`, `GET /notifications?view=government-alerts` | Count for the bell and paged publications with management permission. The inbox retains read state. Publication and retraction enforce authority. |
| `GET /camps/managed`, `PATCH /camps/:id`, `GET /guests/checkout-notices` | Scoped management, capacity, inventory and departures. Public availability continues through `/camps/nearby`, `/camps/search` and `/camps/bounds`. |

For a retry of an officer or responder transition, reuse the same `Idempotency-Key` and body. The saved operation fingerprint lets the server recognize a completed retry. A reused key with different content conflicts. A conflicting assignment or version returns HTTP 409. Refresh the current record before making another decision.

### Dashboard synchronization matrix

| Saved change | Citizen | Government | Rescue team | Camp manager and public |
| --- | --- | --- | --- | --- |
| SOS created | Tracking ID and pending status | Queue, map, counts and inbox | No assignment yet | No citizen data |
| Acknowledge, assign, reassign, decline or escalate | Status and history | Detail, workload and map | Current and previous assignees refresh | No public record |
| Accept, travel, arrive, assist, resolve or cancel | Tracker and private notices | Timeline, active totals, pins and available teams | Inbox, guest intake and history | No public record |
| Team location shared, expired or revoked | No team coordinates | Authorized map updates or falls back to a base | Only the accepted team controls sharing | No public record |
| Verification or hazard change | No private data | Roster, recommendations or hazard layer | Eligibility checked on the server | No public record |
| Shelter, stock, check-in, checkout or walk-in | Relevant stay or camp data | Beds, inventory, shortages and checkout notices | Managed guest and shelter lists | Manager refreshes the stay. Public clients refetch camp availability. |
| Publication or inbox change | Targeted notices | Bell, inbox and publication history | Targeted notices | Role or user audiences only |

[Server fan-out](../backend/services/requestRealtime.js) and [client subscriptions](../frontend/src/services/liveUpdates.ts) reuse `/ws`. Events include `emergency_request_new`, `emergency_request_update`, `responder_roster_updated`, `operations_map_updated`, `shelter_request_new`, `shelter_request_update`, `guest_stay_updated`, `camp_updated`, `notifications_updated` and `government_alert_updated`. A citizen's optional location share is distinct from a team's GPS and uses `emergency_location_update`.

Events follow successful writes. The server derives role and account membership from the signed session and checks guest tracking secrets and expiry. Shared subscriptions batch invalidations over 90 ms, send a heartbeat every 20 seconds and retry a lost connection after three seconds. Reconnection refreshes authorized MongoDB snapshots. Shared views reconcile every 120 seconds when connected or 30 seconds when disconnected. Request trackers have their own subscription and polling fallback. Outdated replies are ignored. Map, incident and roster requests support cancellation.

## Query changes and measurements

The overview matches active requests before aggregation and fetches bounded recent records. Analytics restricts the time range first. Compact lists exclude contact, description and history. The responder join runs after pagination. Team eligibility combines projected queries by collection instead of running a lookup per responder. The UI lazy-loads the map and analytics, debounces queue search and keeps the Leaflet instance mounted. The incident drawer fetches detail and recommendations together.

| Collection | New or changed index | Query or invariant |
| --- | --- | --- |
| EmergencyRequest | `{status:1, urgency:1, createdAt:1, _id:1}` | Match active statuses, prioritize critical then high then normal, oldest first. Replaces the descending urgency declaration. |
| EmergencyRequest | `{updatedAt:-1}` and `{createdAt:-1, _id:-1}` | Most recent changes, date windows and stable chronological pages. |
| EmergencyRequest | `{assignmentSlot:1}` unique sparse | A team can hold only one new active assignment. Unassigned and closed incidents omit the field. |
| EmergencyRequest | `{'teamFix.expiresAt':1}` sparse | Find expired GPS fields without scanning every incident. A TTL index would delete the incident itself. |
| User | `{role:1, 'responderProfile.verified':1, 'responderProfile.active':1, name:1}` | Filter staff by verification and availability before name lookup. |
| Notification | `{createdAt:-1, _id:-1}` and `{'targetAudience.userIds':1, createdAt:-1}` | Chronological pages and user-specific inbox queries. |

Existing `location: 2dsphere` indexes on incidents, camps and area reports were retained, as was the responder/status/update index. Index initialization was exercised only on isolated databases. No destructive index synchronization or record backfill was run. An existing installation must have the unique slot index built before relying on the race protection. Legacy assignments without slots are checked by the workload query.

### Loopback benchmark

Windows, Node 24.13.0, MongoDB 8.2.6 single-member replica set, 10,000 fictional incidents with 180 submitted and 9,820 resolved, one verified team without a base, no camps. Each endpoint received three warm-ups and 20 sequential authenticated HTTP requests including JSON parsing. The before run used the same paths on the original working tree. The original summary ignored the overview selector. The final run had no browser test clients.

| Request | Median before | Median after | p95 before | p95 after |
| --- | ---: | ---: | ---: | ---: |
| Overview summary | 35.54 ms | 15.11 ms | 40.14 ms | 19.35 ms |
| Operations map | 6.73 ms | 19.80 ms | 9.46 ms | 21.75 ms |
| Compact pending queue, 20 rows | 6.24 ms | 15.24 ms | 8.36 ms | 17.20 ms |

**The overview improved. Both the map and queue regressed.** Staff requests now recheck authority in MongoDB and the map also builds the team layer. This run does not isolate the cost of each change. The results describe this small local workload only. They do not establish production throughput or end-to-end response time.

MongoDB `explain("executionStats")` on representative queries showed the following.

| Query | Returned | Documents examined before → after | Keys examined before → after | Blocking sort before → after |
| --- | ---: | ---: | ---: | --- |
| Active priority list | 180 | 180 → 180 | 181 → 180 | Yes → No |
| Recently updated | 7 | 10,000 → 7 | 0 → 7 | Yes → No |
| Within 500 m, limit 5 | 5 | 100 → 100 | 103 → 103 | No → No |
| Busy assignments for the free team | 0 | 0 → 0 | 0 → 0 | No → No |

The Vite main JS chunk fell from 733.21 to 707.68 kB minified and from 226.96 to 221.32 kB gzip between the first build and the final build. Vite still warns about chunks above 500 kB.

## Verification and remaining limits

**16 Node tests passed, zero failures and zero skips.** The production build passed. The browser run used four separate authenticated Chrome contexts, a real Express child process, WebSocket connections and an isolated MongoDB replica set. The contexts obtained tokens through the actual login APIs. This exercise did not test typing credentials into the login forms.

| Check | Observed result |
| --- | --- |
| Empty and incomplete data | A new database with the four users and no incidents or camps showed zero incidents and beds, one verified team. GPS denial and a missing location left the database without an SOS. |
| End-to-end incident | With browser training coordinates, the citizen sent an SOS. The officer saw its marker and coordinates without refreshing, clicked it, saw a qualified team and distance, acknowledged and assigned. The rescue session accepted, departed, arrived, started assistance and recorded resolution. Both the citizen tracker and officer detail reflected the steps. The pin disappeared and counts showed zero pending, zero active, one team available and 48 free beds. |
| Manager and public camp information | The manager changed occupancy. The officer's available beds changed from 48 to 44. The public nearby-camps API returned 20 free beds for the changed camp. |
| Failure and recovery | Stopping the API process triggered a reconnect indicator and failed-load message. Starting a new process on the same port restored the resolved record without manual reload. The MongoDB record retained its status. |
| Browser usability | Verified sidebar sections, active item, inbox read state, inventory, checkout notices, layer visibility, urgency filter, latitude/longitude search, viewport bounds, fit, recenter, fullscreen and incident URL reload. Inspected overview and open incident captures at 1440×960, 820×1080 and 390×844. No document-level horizontal overflow or uncaught page exceptions in the final run. |
| Concurrency and integrity | HTTP tests raced two officers on one incident, two incidents on one team and two reservations on the last bed. Each race produced one 200 and one 409. Also covered decline, reassignment, invalid transitions, duplicate escalation, blocked history edits, check-in, checkout, supplies and guest capacity. |
| Access and GPS | Verified unauthorized access denials, regional filtering, restricted global alert controls, staff read limits, stale bases, consent, wrong responder, expiry cleanup, revocation and cancellation. The routing fixture returned a 125-second estimate displayed as three minutes. A simulated 503 preserved the straight-line distance and omitted the estimate. |

The browser test blocks emergency calls, notification creation and external geocoding. It allows OpenStreetMap tiles for the fictional area. The Node tests exercised an in-app government-only test publication on the isolated database. No emergency service, live responder or real recipient was contacted.

* WebSocket delivery is process-local. A new connection reloads authoritative records. There is no cross-server event bus or durable event replay. A notification write can fail independently of a saved incident. Socket role and region membership are established at authentication. Reconnect sessions after changing scope.
* Map results are capped at 250 per record family, with a warning to narrow the viewport. Directory matching, open-camp summaries and workload checks still process matching sets in memory. Larger rosters, many concurrent viewers, and sustained production traffic need profiling. No Redis or new running service was added.
* The browser run used Chrome at three sizes. Other browsers, physical GPS, live place search, external directions and live routing providers were outside the run. Production location accuracy, network latency and route safety remain unverified.
* The [test harness](../backend/scripts/portal-browser.js) and [benchmark](../backend/scripts/measure-operations.js) run separately from the application. The replica set was shut down and the isolated fixture databases removed after verification. The existing project working tree was left uncommitted.

## Reproduce locally in PowerShell

Use a local Node 24 installation, MongoDB with a single-member replica set for the transactional shelter tests, and Chrome. Run commands from the repository root. On a fresh checkout, install project dependencies with `npm.cmd ci --prefix backend` and `npm.cmd ci --prefix frontend`. If Playwright Core is unavailable, use `npm.cmd install --prefix backend --no-save --package-lock=false playwright-core@1.62.1`. It is a test dependency only.

1. Start a disposable replica set in a separate PowerShell window with an unused local port and an empty directory. Use the installed path to `mongod.exe` if it is outside PATH.

```powershell
$testDir = Join-Path $env:TEMP ('resq054-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $testDir
mongod.exe --dbpath $testDir --bind_ip 127.0.0.1 --port 27954 --replSet resq054
```

2. In the repository window, initialize that new member once and wait for a primary. The following test URI contains no database name. Do not point these commands at an application database.

```powershell
Set-Location backend
node -e "const m=require('mongoose'); (async()=>{await m.connect('mongodb://127.0.0.1:27954/?directConnection=true'); const admin=m.connection.db.admin(); await admin.command({replSetInitiate:{_id:'resq054',members:[{_id:0,host:'127.0.0.1:27954'}]}}); while(!(await admin.command({hello:1})).isWritablePrimary) await new Promise(r=>setTimeout(r,500))})().finally(()=>m.disconnect())"
$env:RESQ_TEST_MONGO_URI = 'mongodb://127.0.0.1:27954/?replicaSet=resq054'
node --test --test-isolation=none --test-reporter=spec
Set-Location ../frontend
npm.cmd run build
Set-Location ../backend
node scripts/portal-browser.js
node scripts/measure-operations.js
```

3. The scripts create random database names and clean them up on normal exit. The integration suite skips without `RESQ_TEST_MONGO_URI`. Screenshots go to the OS temporary directory unless `RESQ_SCREENSHOTS` names an existing output directory. Stop the temporary `mongod` with Ctrl+C when finished. The browser harness serves the built UI itself and does not require a live development server.

For a manual walkthrough on a separately configured local development database, run `npm.cmd run dev` in `backend` and `frontend` in separate windows. The Vite client uses port 3000 and proxies API and WebSocket traffic to port 5000. Use only fictional accounts and an isolated database. The normal development server does not include the browser harness's external-action blocks.
