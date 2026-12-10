# Changelog

## [0.4.1](https://github.com/Cadenway/cadenway-organization-service/compare/v0.4.0...v0.4.1) (2026-12-09)


### Bug Fixes

* **audit:** write outputs in english and export the audit log by language ([#68](https://github.com/Cadenway/cadenway-organization-service/issues/68)) ([2421d88](https://github.com/Cadenway/cadenway-organization-service/commit/2421d88111644a0ca785d1e430997fec90e853d2))

## [0.4.0](https://github.com/Cadenway/cadenway-organization-service/compare/v0.3.0...v0.4.0) (2026-12-08)


### Features

* **billing:** enforce versioned seat entitlements ([#39](https://github.com/Cadenway/cadenway-organization-service/issues/39)) ([929e9eb](https://github.com/Cadenway/cadenway-organization-service/commit/929e9ebddbe2c78d91d8a0e7c88bb5f68180493a))
* **organization:** expose member names for task exports ([#33](https://github.com/Cadenway/cadenway-organization-service/issues/33)) ([2ae1ee0](https://github.com/Cadenway/cadenway-organization-service/commit/2ae1ee035cbfacec478f99e47b7cb63646757ed1))
* **organizations:** accept the new billing limits and record subscription.changed.v2 ([#61](https://github.com/Cadenway/cadenway-organization-service/issues/61)) ([8704f12](https://github.com/Cadenway/cadenway-organization-service/commit/8704f12744358f7a78462e9ec4260dc514e0852c))
* **organizations:** add an internal http query for members ([#44](https://github.com/Cadenway/cadenway-organization-service/issues/44)) ([dd33e04](https://github.com/Cadenway/cadenway-organization-service/commit/dd33e04c08f969211b4736c245af094caa0b19cb))
* **organizations:** add keyed organization creation with replay records ([#67](https://github.com/Cadenway/cadenway-organization-service/issues/67)) ([3bdc268](https://github.com/Cadenway/cadenway-organization-service/commit/3bdc26872df719401714cf187a1fce92cc73f8d7))
* **organizations:** add organizations, members, invitations and the user directory ([#26](https://github.com/Cadenway/cadenway-organization-service/issues/26)) ([755f18b](https://github.com/Cadenway/cadenway-organization-service/commit/755f18bd14420d94df8e6c45a984c8713f1e5bd7))
* **organizations:** bound keyed invitation batches with a replay record budget ([#50](https://github.com/Cadenway/cadenway-organization-service/issues/50)) ([7734190](https://github.com/Cadenway/cadenway-organization-service/commit/77341900bb86e985c3093024cbeefbec4fb03d2b))
* **organizations:** enforce the free plan seat limit when enabled ([#37](https://github.com/Cadenway/cadenway-organization-service/issues/37)) ([7afc7d2](https://github.com/Cadenway/cadenway-organization-service/commit/7afc7d20cbe2f838c199280b8c6c7f64d0c7cc99))
* **organizations:** export memberships for offline task recovery ([#40](https://github.com/Cadenway/cadenway-organization-service/issues/40)) ([73f57ff](https://github.com/Cadenway/cadenway-organization-service/commit/73f57ff6f9a5abca56988994576a0aec38b13130))
* **organizations:** expose authoritative search evidence ([#35](https://github.com/Cadenway/cadenway-organization-service/issues/35)) ([d839e41](https://github.com/Cadenway/cadenway-organization-service/commit/d839e4143ef65831d73e71278d39900f2de54faf))
* **organizations:** expose signed billing authority ([#36](https://github.com/Cadenway/cadenway-organization-service/issues/36)) ([a59bb39](https://github.com/Cadenway/cadenway-organization-service/commit/a59bb390034cb9f62068d399c951aaeca0078a97))
* **organizations:** follow address changes and account deletions ([#29](https://github.com/Cadenway/cadenway-organization-service/issues/29)) ([c8e21bf](https://github.com/Cadenway/cadenway-organization-service/commit/c8e21bf0ec6d858e1e9bf46b5d553a512d40d52d))
* **organizations:** keep the two-step verification of accounts for owners and admins ([#31](https://github.com/Cadenway/cadenway-organization-service/issues/31)) ([ca3d0bc](https://github.com/Cadenway/cadenway-organization-service/commit/ca3d0bc82d14bbac42e7865cec099f00f6f3dd10))
* **organizations:** list the active memberships of an account for realtime-gateway ([#55](https://github.com/Cadenway/cadenway-organization-service/issues/55)) ([ff9b60c](https://github.com/Cadenway/cadenway-organization-service/commit/ff9b60cb0f64701354969e4a28234a080ec1240d))
* **organizations:** make invitation batches idempotent and read invitation states ([#47](https://github.com/Cadenway/cadenway-organization-service/issues/47)) ([6ac8e86](https://github.com/Cadenway/cadenway-organization-service/commit/6ac8e86206b366477b897846f5de3a1de6116714))
* **organizations:** provide scoped live membership proofs ([#41](https://github.com/Cadenway/cadenway-organization-service/issues/41)) ([e53643c](https://github.com/Cadenway/cadenway-organization-service/commit/e53643cfd2ff9a618e58877addec84ab3c431687))
* **organizations:** record and answer the last activity of each member ([#65](https://github.com/Cadenway/cadenway-organization-service/issues/65)) ([d8bb66f](https://github.com/Cadenway/cadenway-organization-service/commit/d8bb66fb034e5ab13624d815265282280eade933))
* **organizations:** record and serve the organization audit log ([#59](https://github.com/Cadenway/cadenway-organization-service/issues/59)) ([4ce7241](https://github.com/Cadenway/cadenway-organization-service/commit/4ce7241d2d06795b085e1b7ea0432f70fd03a057))
* **organizations:** record monthly quota crossings in the audit log ([#62](https://github.com/Cadenway/cadenway-organization-service/issues/62)) ([66963a9](https://github.com/Cadenway/cadenway-organization-service/commit/66963a949df7551997f8e83820d5a415f26f8ab7))
* **organizations:** refuse organization addresses reserved by the web app ([#46](https://github.com/Cadenway/cadenway-organization-service/issues/46)) ([cc74a29](https://github.com/Cadenway/cadenway-organization-service/commit/cc74a297d643d391c738b1355d49d356f5159668))
* **organizations:** reserve and manage private organization logos ([#34](https://github.com/Cadenway/cadenway-organization-service/issues/34)) ([ec8a98d](https://github.com/Cadenway/cadenway-organization-service/commit/ec8a98d89741a9a29930fb65353ac0977e62829a))
* **organizations:** schedule, cancel and complete the deletion of an organization ([#63](https://github.com/Cadenway/cadenway-organization-service/issues/63)) ([d2b7728](https://github.com/Cadenway/cadenway-organization-service/commit/d2b7728cd85e9a35459e3bef5bb1cfb816934fa6))
* **organizations:** serve the invitation link and the transfer of ownership ([#60](https://github.com/Cadenway/cadenway-organization-service/issues/60)) ([39e0cb4](https://github.com/Cadenway/cadenway-organization-service/commit/39e0cb4d057892034815d433d8f98439db8d8a8e))
* **organizations:** serve the organization deletion states ([#64](https://github.com/Cadenway/cadenway-organization-service/issues/64)) ([3d1dc02](https://github.com/Cadenway/cadenway-organization-service/commit/3d1dc02aa322241c859d4836909f35ea935c0b59))
* **organizations:** verify current automation recipients ([#38](https://github.com/Cadenway/cadenway-organization-service/issues/38)) ([db67411](https://github.com/Cadenway/cadenway-organization-service/commit/db674119fed1f108b5c2df82a840217b34b5b0f0))


### Bug Fixes

* **organizations:** answer 409 when a lease-governed idle timeout ends a keyed batch session ([#54](https://github.com/Cadenway/cadenway-organization-service/issues/54)) ([d530c4e](https://github.com/Cadenway/cadenway-organization-service/commit/d530c4eb2b425fd3417d82f2531afbe771cec68c))
* **organizations:** answer 409 when the lease deadline cancels a keyed batch ([#53](https://github.com/Cadenway/cadenway-organization-service/issues/53)) ([3f67b90](https://github.com/Cadenway/cadenway-organization-service/commit/3f67b9071362b7ecf5dd3165aca4f8fd7cdc6d41))
* **organizations:** discard stuck replay purge connections ([#48](https://github.com/Cadenway/cadenway-organization-service/issues/48)) ([6d8c327](https://github.com/Cadenway/cadenway-organization-service/commit/6d8c32766056ce2b5ea255f8031b81ff3b72d468))
* **organizations:** fail replay purge ticks cut short with no progress ([#49](https://github.com/Cadenway/cadenway-organization-service/issues/49)) ([d2efcab](https://github.com/Cadenway/cadenway-organization-service/commit/d2efcab9349145df83a649dbf225cd1b84ae6394))
* **organizations:** limit invitation emails and keep retrying directory events for a day ([#28](https://github.com/Cadenway/cadenway-organization-service/issues/28)) ([f907829](https://github.com/Cadenway/cadenway-organization-service/commit/f907829637699558ea19510caf5b8c47b9a766b9))
* **organizations:** make the lease of a keyed batch its commit deadline ([#52](https://github.com/Cadenway/cadenway-organization-service/issues/52)) ([2852e89](https://github.com/Cadenway/cadenway-organization-service/commit/2852e89cbf09fc05688bbf119e6364af9ba3b4b0))
* **organizations:** protect account deletion and expose active Checkout seats ([#43](https://github.com/Cadenway/cadenway-organization-service/issues/43)) ([69b4196](https://github.com/Cadenway/cadenway-organization-service/commit/69b419675d86612b3de0f6b7900072e30dab75aa))
* **organizations:** protect membership and invitation authority ([#42](https://github.com/Cadenway/cadenway-organization-service/issues/42)) ([dd6a355](https://github.com/Cadenway/cadenway-organization-service/commit/dd6a355061e649027507698964bee041f1c9cd81))
* **organizations:** recheck a concurrent index before dropping the one it replaces ([#58](https://github.com/Cadenway/cadenway-organization-service/issues/58)) ([c2d9596](https://github.com/Cadenway/cadenway-organization-service/commit/c2d959633f27f4928338939f72e7806078284542))
* **organizations:** report replay purge commits whose answer was lost ([#51](https://github.com/Cadenway/cadenway-organization-service/issues/51)) ([a2fb140](https://github.com/Cadenway/cadenway-organization-service/commit/a2fb140cbbb914871ae832deee69e58c06ed6054))


### Performance Improvements

* **organizations:** read the memberships of an account from the cursor in index order ([#57](https://github.com/Cadenway/cadenway-organization-service/issues/57)) ([a538cb7](https://github.com/Cadenway/cadenway-organization-service/commit/a538cb71fad527118caca9b573d4b9f118d05805))

## [0.3.0](https://github.com/Cadenway/cadenway-organization-service/compare/v0.2.0...v0.3.0) (2026-11-16)


### Features

* wire messaging and the outbox onto nest-common 0.3.0 ([#20](https://github.com/Cadenway/cadenway-organization-service/issues/20)) ([bca2307](https://github.com/Cadenway/cadenway-organization-service/commit/bca23071abf405a43feb14cf009e89868ab562a4))


### Bug Fixes

* **deploy:** keep the migrator url out of the running service ([#22](https://github.com/Cadenway/cadenway-organization-service/issues/22)) ([2b5c33e](https://github.com/Cadenway/cadenway-organization-service/commit/2b5c33ecb68a9f127e06d222d4b5845a250f7d44))

## [0.2.0](https://github.com/Cadenway/cadenway-organization-service/compare/v0.1.0...v0.2.0) (2026-11-15)


### Miscellaneous Chores

* release 0.2.0 ([424bac5](https://github.com/Cadenway/cadenway-organization-service/commit/424bac5380ce3cad809a93de883d435119872793))

## 0.1.0 (2026-11-12)


### Bug Fixes

* **deploy:** sign the deploy commits with the bot's noreply address ([#3](https://github.com/Cadenway/cadenway-organization-service/issues/3)) ([d57c158](https://github.com/Cadenway/cadenway-organization-service/commit/d57c15876a357ef1c0f184f9536734f58e6c1b1b))
