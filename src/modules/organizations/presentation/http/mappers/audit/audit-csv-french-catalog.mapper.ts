import type { AuditCsvCatalog } from './audit-csv-catalog.mapper.js';

/**
 * The French copy of the audit-log CSV export, for a person whose account language is `fr` or
 * `fr-*` (`openapi/public/organizations.yaml`, `exportAuditLog`). The only file of the service that
 * holds French: the headers of the mockup, the labels of the web application for the roles and the
 * plans, and the sentence of each action, word for word as the export wrote them before the
 * contracts were translated.
 */
export const FRENCH_AUDIT_CSV_CATALOG: AuditCsvCatalog = {
  headers: ['Date', 'Auteur', 'Action', 'Cible', 'Adresse IP'],
  formerMember: 'Ancien membre',
  roles: { owner: 'Propriétaire', admin: 'Administrateur', member: 'Membre', guest: 'Invité' },
  plans: { free: 'Gratuit', team: 'Équipe', enterprise: 'Entreprise' },
  metrics: {
    seats: 'Sièges',
    storage: 'Stockage',
    'api-calls': 'Appels d’API (mois)',
    'automation-runs': 'Exécutions d’automatisations (mois)',
  },
  fields: {
    name: 'Nom',
    slug: 'Adresse',
    description: 'Description',
    website: 'Site web',
    defaultLanguage: 'Langue par défaut',
  },
  reasons: {
    cancelled: 'Annulé',
    replaced: 'Remplacé',
    declined: 'Refusé',
    'recipient-ineligible': 'Destinataire non éligible',
    'organization-deletion-scheduled': 'Suppression de l’organisation programmée',
  },
  actions: {
    organizationCreated: 'a créé l’organisation',
    organizationUpdated: 'a modifié le profil de l’organisation',
    logoChanged: 'a changé le logo de l’organisation',
    ownershipOffered: (person: string): string =>
      `a proposé la propriété de l’organisation à ${person}`,
    ownershipTransferCancelled: 'a annulé le transfert de propriété',
    ownershipTransferred: 'a transféré la propriété de l’organisation',
    deletionScheduled: 'a programmé la suppression de l’organisation',
    deletionCancelled: 'a annulé la suppression de l’organisation',
    memberJoined: 'a rejoint l’organisation',
    roleChanged: (person: string): string => `a changé le rôle de ${person}`,
    memberRemoved: (person: string): string => `a retiré ${person}`,
    invited: 'a invité',
    invitationRevoked: 'a révoqué l’invitation',
    invitationLinkCreated: 'a créé le lien d’invitation',
    invitationLinkRegenerated: 'a régénéré le lien d’invitation',
    invitationLinkDisabled: 'a désactivé le lien d’invitation',
    planChanged: 'a changé de plan',
    quotaAlert: 'a envoyé une alerte de quota',
  },
  validityDays: (days: string): string => `${days} jours`,
  threshold: (metric: string, percent: string): string => `${metric} à ${percent} %`,
};
