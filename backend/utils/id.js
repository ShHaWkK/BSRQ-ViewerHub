import crypto from 'node:crypto';

// Identifiant court, imprévisible (utilisé aussi pour les liens magiques)
export function genId() {
  return crypto.randomBytes(9).toString('base64url');
}
