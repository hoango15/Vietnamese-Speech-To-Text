# Project management

Part 5 covers the project list, creation and settings, project overview, membership, ownership transfer, and project trash. Open `/projects` for accessible projects or `/my-projects` for personal projects owned by the current account. Open `/projects/{id}?tab=members` to view membership.

## List and project settings

- Search, status, personal/team scope, company (ADMIN), personal content type, trash, sorting and pagination are kept in the URL. Changing a filter returns to page 1. Personal-project routes always request `scope=PERSONAL&owned=true`, regardless of conflicting URL filters.
- Results use 20 items per page. The server orders the entire result by recent updates; title sorting applies to the current page only.
- ADMIN, COMPANY_OWNER and MEMBER can create projects. TEAM creation requires ADMIN or a company owner with a company. MEMBER creates personal projects. A personal project has a VIDEO, IMAGE, LECTURE or AUDIO type and does not inherit a company ID.
- Settings require `can_manage`. Editing keeps scope and company unchanged. New or renamed titles must contain non-whitespace text and at most 299 Unicode code points after trimming. An unchanged legacy 300-character title can be retained when editing other fields. Descriptions allow 10,000 characters. Supported language values are `vi`, `en`, `fr`, `th`, and `auto`.
- Saving locks form fields and dismissal. A failed save retains the draft and displays the API error. API conflicts, including attempts to change content type while processing or incompatible existing sources, are displayed without discarding the form.

## Overview and membership

The overview loads source metadata, recent jobs, project activities and membership independently. Failed sections have retry controls. Its member summary links to the full membership tab and labels PROJECT_MANAGER correctly. Opening membership does not require a valid selected media ID and does not mount source editors. Other URL filters and the selected media remain available when changing tabs. Existing recording, upload and unsaved-editor navigation guards still apply.

Members see the project owner and shared accounts. Managers can add an account by email, change an existing permission directly, or remove access after confirmation. Successful mutations reload membership and project metadata; failures retain the existing data and report the server error. Inactive accounts cannot receive permission updates through the listed selector, but their existing access can be revoked.

| Capability | UI and API rule |
| --- | --- |
| View a project and its membership | Project visibility is granted by the server; this does not imply edit or management permission. |
| Edit project content | `can_edit`. A global VIEWER remains read-only. |
| Edit project settings | `can_manage`. |
| Share a TEAM project | `can_invite`: ADMIN, the authorized company owner, or a delegated project manager. |
| Share a PERSONAL project | ADMIN only, with explicit server permission. Personal ownership or delegation does not grant sharing. |
| Assign PROJECT_MANAGER | ADMIN only, to an eligible active MEMBER. This changes the project permission, never the global account role. |
| Modify/remove an existing PROJECT_MANAGER | ADMIN only. Owners and other delegates see this membership as read-only. |
| Manage members as a delegate | Only ordinary MEMBER/VIEWER targets allowed by the project/company rules. No account-directory lookup is requested. |
| Grant EDITOR to a global VIEWER | Disabled in the existing-member selector. Server authorization is authoritative for typed email invitations. |
| Delete an entire project | Authorized owner/company owner or ADMIN. Delegated managers do not get project deletion controls. |
| Transfer ownership | ADMIN only. |

Account suggestions call `/users/lookup` for authorized administrators and company owners. Delegates invite by email without calling this privileged directory endpoint. The backend validates active accounts, organization/company membership, company-project access, personal sharing and every requested permission.

## Ownership transfer

ADMIN opens **Chuyển quản lý** from membership. The dialog searches the account directory with 20 accounts per page; pagination covers the complete directory. A page without eligible accounts offers a search/page hint. Search or page changes clear the previous selection.

Eligible targets are active accounts other than the existing owner:

- TEAM: ADMIN or the matching company owner.
- PERSONAL: ADMIN, COMPANY_OWNER or MEMBER.

The server must verify actual company ownership and all access constraints again. Transfer requires confirmation. Loading failures can be retried; transfer failures keep the selected account. Pending requests lock selection, search and dismissal and block duplicate submissions. Success refreshes the project and membership in place. A completion after leaving the project does not update the departed view.

## Trash

Soft deletion requires confirmation and uses `DELETE /projects/{id}`. Open **Thùng rác** to restore or permanently delete an authorized project. Permanent deletion has a separate irreversible-action confirmation and calls `DELETE /projects/{id}/trash`; active projects have no permanent-delete control.

A successful removal or restore returns to the last populated page when necessary. It preserves current filters and does not overwrite newer filters or a destination opened while the request was pending. Failed mutations keep the row and show the server error. ADMIN also retains **Chuyển cho tôi và khôi phục**: transfer ownership first, restore only after transfer succeeds. A failed transfer does not issue the restore request.

The backend controls trash visibility, retention, active-job restrictions, owner eligibility for restoration, database deletion and durable physical-file cleanup. The frontend does not delete files itself.

## API contract

Paths below are relative to `/api`. All requests use the existing authenticated API client. List responses have `{ items, total }`.

| Method and path | Request / response |
| --- | --- |
| `GET /projects` | `q`, `status`, `deleted`, `page`, `page_size=20`; optional `scope`, `owned`, `project_type`, `company_id`. Returns project list. |
| `POST /projects` | `{ project_title, project_description, language_code, project_scope, project_type? , company_id? }`; returns authoritative Project. Personal creation sends a type and omits company ID. |
| `GET /projects/{id}` | Returns Project with owner, scope/type, metadata and permission capabilities. |
| `PATCH /projects/{id}` | `{ project_title, project_description, language_code, project_type? }`; returns authoritative Project. |
| `DELETE /projects/{id}` | Soft-delete acknowledgement. |
| `POST /projects/{id}/restore` | Returns restored Project. |
| `DELETE /projects/{id}/trash` | Permanent-deletion acknowledgement. |
| `GET /projects/{id}/members` | All visible members with `user_id`, `email`, `full_name`, `permission`, `is_active`, `user_role_code`. |
| `POST /projects/{id}/members` | `{ email, permission }`, where permission is EDITOR, VIEWER or PROJECT_MANAGER; adds or updates membership. |
| `DELETE /projects/{id}/members/{user_id}` | Removes membership; acknowledgement. |
| `GET /users/lookup` | `q`, optional `company_id`; active account suggestions for authorized ADMIN/company-owner actors. |
| `GET /users` | `q`, `page`, `page_size=20`; paginated accounts for ADMIN ownership transfer. |
| `PATCH /projects/{id}/owner` | `{ user_id }`; returns authoritative Project. |
| `GET /projects/{id}/activities` | Project-scoped audit list for the overview. |
| `GET /projects/{id}/jobs` | Job list for the overview and processing history. |
| `GET /projects/{id}/media` | Media list used by project detail and overview. |

Project capabilities include `can_manage`, `can_edit`, `can_invite` and `is_project_manager`. The frontend never derives administrative access from PROJECT_MANAGER. The API must enforce permissions on every request and return HTTP errors with a usable `detail` message. UI visibility is not an authorization boundary.

## Verification and integration

Run in `frontend`:

```sh
npm ci
npm test
npm run typecheck
npm run build
```

The project tests cover protected routes, list filters, create/edit, Unicode and legacy titles, languages, pending saves, member invitations/updates/removal, restricted roles, ownership search and transfer, confirmation/failure handling, trash/restore/purge, page repair and stale navigation. Other frontend tests verify existing authentication and content workflows alongside these changes.

This publication contains frontend code and tests. A compatible backend must provide the routes and permission fields above, including PROJECT_MANAGER support and permanent project trash deletion. Automated frontend tests use controlled API responses; they do not establish that a running deployment has those backend changes. No backend migration or deployment is performed by publishing this branch.