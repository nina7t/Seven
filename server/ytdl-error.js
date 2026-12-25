/**
 * Résume un échec de yt-dlp (erreur levée par youtube-dl-exec).
 *
 * Ses avertissements disent pourquoi YouTube a refusé (code HTTP, coupure…), alors que
 * l'erreur finale reste vague : « Failed to extract any player response ». Ils sont
 * rendus à part : mêlés au message, ils fausseraient le tri des erreurs (un simple
 * « format not available » passerait pour une vidéo supprimée).
 *
 * @returns {{ message: string, cause: string|null, warnings: string[] }}
 */
function summarizeYtdlError(error, timeoutMs) {
  const lines = String(error?.stderr || '').split('\n').map(l => l.trim()).filter(Boolean);
  const warnings = [...new Set(lines.filter(l => l.startsWith('WARNING:')).map(l => l.slice(8).trim()))];
  const errors = lines.filter(l => l.startsWith('ERROR:'));
  const timedOut = error?.signalCode === 'SIGTERM';
  const message = timedOut
    ? `Extraction interrompue après ${Math.round(timeoutMs / 1000)} s`
    : errors.join(' ') || String(error?.message || 'échec inconnu');
  const cause = [...warnings, ...errors].join('\n')
    .match(/HTTP Error \d{3}(?:: [A-Za-z ]+)?|timed out|Connection (?:refused|reset|aborted)[a-z ]*|Name or service not known|Sign in to confirm[^.\n]*|IP is likely being blocked/i);
  return { message, cause: cause ? cause[0].trim() : (warnings[0]?.slice(0, 160) || null), warnings };
}

module.exports = { summarizeYtdlError };
