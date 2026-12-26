# Stage 0: foundations

21 requirements from the tracker. "Walkthrough" is the browser test `web/e2e/foundations.spec.ts`; the other names are server tests under `server/`.

| Requirement | What was built | Checked by |
| --- | --- | --- |
| OWN-027 audit log for the Owner | Audit log screen, filters by action, person and dates | `AuditTests`, walkthrough |
| OWN-032 change Manager permissions | Roles screen; a change works on the next click | `RoleTests`, walkthrough |
| OWN-044 Owner creates Managers only | The Owner's form offers only Manager | `test_who_can_create_whom`, walkthrough |
| MGR-015 restaurant profile | Restaurant screen for the Owner, GSTIN checked by its check digit | `RestaurantTests`, `GstinTests`, walkthrough |
| MGR-032 create staff | Add a person, with a one-time password slip | `TeamTests`, walkthrough |
| MGR-033 assign roles | Manager gives Cashier, Waiter, Chef or Kitchen staff | `test_a_manager_cannot_promote_someone_to_manager` |
| MGR-034 switch accounts off | Needs a reason, ends their session at once | `test_switching_off_ends_their_session_and_needs_a_reason`, walkthrough |
| MGR-035 reset staff password | New temporary password, old sessions end | `test_a_new_password_ends_their_session` |
| MGR-037 staff list | Name, role, status, last sign-in | `test_the_list_hides_contact_details_of_people_you_do_not_look_after` |
| ALL-001 sign in and out | Staff sign-in | `SignInTests`, walkthrough |
| ALL-002 change own password | My account; signs out other devices | `test_changing_it_ends_every_other_session` |
| ALL-003 forgotten password | Emailed link when a mail server is set, otherwise from the Manager or Owner | `test_reset_by_email`, walkthrough |
| ALL-004 session timeout | 30 minutes without use (adjustable), 12 hours after signing in at most, for each tab apart | `test_the_session_ends_after_a_quiet_period`, `test_each_ends_by_itself_and_a_copy_never_lasts_longer`, walkthrough `tabs` |
| ALL-005 home screen by role | Each role sees only its own screens | Walkthrough |
| ALL-006 own profile | My account | `test_own_profile_cannot_change_role_or_username`, walkthrough |
| ALL-007 permissions as data | Which role holds what is stored in the database | `RoleTests` |
| ALL-008 every call authorised | The server refuses anything not explicitly allowed | `GateTests` fails if any call is missing from its list |
| ALL-009 only permitted records | A Manager cannot open or change the Owner or another Manager | `test_a_manager_cannot_touch_the_owner_or_another_manager` |
| ALL-013 phone, tablet, desktop | One app for all sizes | Walkthrough checks no screen scrolls sideways at 390 px |
| ALL-015 audit log | Every sign-in and change; the database refuses edits and deletions | `test_the_database_refuses_to_change_history` |
| ALL-016 web protection | HTTPS through Caddy, strict content policy, CSRF token on every write, parameterised queries | `test_writes_need_the_csrf_token`, `test_pages_carry_security_headers` |

## Left for later on purpose

- **Emergency access for the Owner** moves to stage 2. It lends operational permissions, and none exist yet.
- **The restaurant website** is one plain page until stage 3.
- **Another staff language**, Hindi, came in stage 5.
- Someone with access to the database server itself can still remove the protection on the audit log. Keep that access to the Owner.
