/**
 * Constant FORMER_MEMBER_NAME
 *
 * @description
 * The name shown for an account identity-service deleted, wherever it still appears, such as the
 * sender of a pending invitation (`invitedBy.name`). The copy of `user.deleted.v1` in
 * `asyncapi/identity-service.yaml` and of the account deletion in `openapi/public/auth.yaml`
 * ("attributed to "Former member""): the directory forgets the name and the address of a deleted
 * account, so nothing else can be shown. English, as every text this service answers.
 *
 * @type {string}
 */
export const FORMER_MEMBER_NAME: string = 'Former member';
