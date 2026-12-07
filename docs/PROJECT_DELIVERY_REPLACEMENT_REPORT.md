# Project Delivery Management — Final Delivery Report

## Architecture

```
Client → Project → ProjectService → ProjectTask → ProjectDailyReport
                         ↓ approve
                   Progress engine → Service % → Project %
                         ↓
              Evening combined + Monthly snapshots
```

## Models created/updated

| Model | Collection | Notes |
|-------|------------|-------|
| Project (updated) | projects | `startDate`, `deadline`, `submittedProgress`, `approvedProgress`, `deliveryEnabled` |
| ProjectService | projectservices | Per project+service assignment + targets |
| ProjectTask | projecttasks | Nested tasks under services |
| ProjectDailyReport | projectdailyreports | Unique task+employee+workDate |
| ProjectProgressSnapshot | projectprogresssnapshots | Frozen monthly history |

**Not deleted:** `clientworkplans`, `dailytasks`, evening report collections.

## APIs

Prefix: `/api/v1/admin/project-delivery/`

- `GET my-work`
- `GET/POST projects/:id`, `projects/:id/activity`, `projects/:id/sync-services`, `projects/:id/services`
- `PATCH services/:serviceId`
- `POST services/:serviceId/tasks`
- `GET/PATCH tasks/:taskId`, `POST tasks/:taskId/comments`, `POST tasks/:taskId/reports`
- `GET reports`, `POST reports/:reportId/review`
- `GET monthly`, `GET evening-combined`

Existing `/admin/projects/*` kept for Urgent Work / dashboard compatibility. Project create also dual-writes delivery services/tasks from workPlan payload.

## Frontend

- `ProjectDeliveryPanel` on project detail (services, tasks, reports approve, activity)
- `/dashboard/my-work` — My Assigned Work
- `/dashboard/delivery-evening` — combined client+date from delivery reports
- `/dashboard/project-monthly-reports` — monthly + freeze snapshot
- Nav cutover: My assigned work primary; legacy todos/evening labeled legacy
- Soft-retire: employees cannot create/push legacy daily todos

## Permission matrix

| Action | Who |
|--------|-----|
| View assigned project/service/task | Assignee, RM, senior (downline), MANAGE/ADMIN |
| Create/edit project & services | CREATE/EDIT/MANAGE_PROJECTS |
| Create task | Editors, RM, or service employee |
| Submit daily report | Task assignee (server-enforced) |
| Approve/reject report | RM, MANAGE, or EDIT with team access |
| Monthly / evening combined | Project viewers with scope |

## Migration

Script: `Backend/scripts/migrateWorkPlansToDelivery.js`

1. Backup MongoDB (`projects`, `clientworkplans`, `dailytasks`, evening reports).
2. Dry-run: `node scripts/migrateWorkPlansToDelivery.js --dry-run`
3. Run: `node scripts/migrateWorkPlansToDelivery.js`
4. Verify counts: services/tasks vs work-plan parts; spot-check approvedDone.
5. Set `SHOW_LEGACY_WORK_PLANS = false` in `Frontend/src/constants/projectDelivery.js` after verify.

## Tests / build

- `npm test` in Backend → `projectProgress.test.js` (clamp, quantity/percent, weighted averages)
- Frontend production build should be run: `cd Frontend && npm run build`
- Manual E2E checklist in plan Phase 2 §5

## Regression status

- Unrelated modules (Attendance, Clients, Leads, Tickets, Auth) untouched at model level
- Urgent Work still uses Project `_id`
- Legacy evening reports / daily todos remain readable (legacy nav)

## Known issues

- Attachments on daily reports/tasks: schema ready; upload UI not wired to Cloudinary in Phase 1 UI (API accepts empty attachments)
- Dashboard “today work” still uses legacy day slots until a follow-up points it at ProjectDailyReport
- Re-running migration updates existing legacy-linked tasks; review before production freeze

## Rollback

1. Revert nav labels in `mockData.js` to point primary items at `/dashboard/daily-tasks` and legacy evening routes
2. Set `SOFT_RETIRE_DAILY_TODOS` false / remove employee blocks in `DailyTasks.jsx`
3. Set `SHOW_LEGACY_WORK_PLANS = true`
4. Keep new collections (no delete) — old UI still works against Project + ClientWorkPlan

## Phase completion

- Phase 1: models, APIs, progress engine, Admin delivery UI, My Work, progress tests
- Phase 2: evening combined, monthly snapshots, migration script, nav cutover, soft-retire legacy todos, this report
