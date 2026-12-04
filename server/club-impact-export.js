"use strict";
/* Export en lecture seule pour Club Impact Omnisports.
   Activé seulement si la variable d'environnement CLUB_IMPACT_KEY est définie (24 caractères minimum).
   Club Impact envoie la même clé dans l'en-tête « x-club-impact-key ».
   On n'envoie que des totaux : aucun nom de fournisseur, de salarié, ni description de mouvement. */
const crypto = require("node:crypto");

function keyIsValid(req) {
  const expected = process.env.CLUB_IMPACT_KEY || "";
  const given = String(req.headers["x-club-impact-key"] || "");
  if (expected.length < 24 || !given) return false;
  const a = crypto.createHash("sha256").update(expected).digest();
  const b = crypto.createHash("sha256").update(given).digest();
  return crypto.timingSafeEqual(a, b);
}

function sectionExport(store, s) {
  const cfg = store.getConfig(s.id) || {};
  const txs = store.listTransactions(s.id);
  const accounts = (cfg.accounts || []).map((a) => ({ id: a.id, name: a.name, opening: Number(a.opening) || 0, balance: Number(a.opening) || 0 }));
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const totals = new Map();
  let unvalidated = 0;
  let uncategorized = 0;
  let lastDate = null;
  for (const t of txs) {
    const amount = Number(t.montant) || 0;
    if (t.type === "entree" && byId.has(t.accountId)) byId.get(t.accountId).balance += amount;
    else if (t.type === "sortie" && byId.has(t.accountId)) byId.get(t.accountId).balance -= amount;
    else if (t.type === "transfert") {
      if (byId.has(t.accountId)) byId.get(t.accountId).balance -= amount;
      if (byId.has(t.toAccountId)) byId.get(t.toAccountId).balance += amount;
    }
    if (!t.valide) unvalidated++;
    if (t.type !== "transfert" && !t.catId) uncategorized++;
    if (t.dateOp && (!lastDate || t.dateOp > lastDate)) lastDate = t.dateOp;
    if (t.type !== "entree" && t.type !== "sortie") continue;
    const month = t.dateOp ? String(t.dateOp).slice(0, 7) : null;
    const key = [t.type, t.catId || 0, t.subId || 0, month].join("|");
    const row = totals.get(key) || { type: t.type, cat: t.catId || null, sub: t.subId || null, month, total: 0, count: 0 };
    row.total += amount;
    row.count++;
    totals.set(key, row);
  }
  const round = (n) => Math.round(n * 100) / 100;
  const meta = cfg.meta || {};
  return {
    id: s.id,
    name: s.name,
    season: meta.saison || null,
    seasonStartYear: meta.seasonStartYear || null,
    accounts: accounts.map((a) => ({ ...a, balance: round(a.balance) })),
    categories: { sortie: cfg.categories?.sortie || [], entree: cfg.categories?.entree || [] },
    budget: cfg.budget || {},
    budgetSub: cfg.budgetSub || {},
    totals: [...totals.values()].map((r) => ({ ...r, total: round(r.total) })),
    movements: txs.length,
    unvalidated,
    uncategorized,
    lastDate,
  };
}

/** Répond à GET /api/club-impact/export. Renvoie true si la requête a été traitée. */
function handle(req, res, pathname, method, store, sendJson) {
  if (pathname !== "/api/club-impact/export" || method !== "GET") return false;
  if (!process.env.CLUB_IMPACT_KEY) {
    sendJson(res, 404, { error: "not_found" });
    return true;
  }
  if (!keyIsValid(req)) {
    sendJson(res, 401, { error: "bad_key", message: "Clé Club Impact incorrecte." });
    return true;
  }
  const sections = store.listSections().map((s) => sectionExport(store, s));
  sendJson(res, 200, { version: 1, exportedAt: new Date().toISOString(), sections });
  return true;
}

module.exports = { handle };
