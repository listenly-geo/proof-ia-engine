/**
 * MACHINE DE PROSPECTION AUTONOME — CORENTIN AI VOICE
 *
 * Cycle quotidien (tout est automatique) :
 *  06h  Découverte : Claude (API + recherche web) trouve de nouveaux SaaS,
 *       le script vérifie chaque prospect (site, preuve, e-mail affiché sur
 *       une page officielle, doublons) puis l'ajoute à l'onglet Prospection.
 *  09h-17h (lun-ven)  Envoi du 1er mail aux prospects vérifiés (limite/jour).
 *  Relances J+4 et J+9, arrêt si réponse ou rebond.
 *  08h  Rapport quotidien envoyé par e-mail.
 *
 * Tout se règle dans l'onglet « Réglages » (messages, segments, limites).
 * La clé API se saisit via le menu Prospection (jamais dans le code).
 */

const CONFIG = Object.freeze({
  SPREADSHEET_ID: '1M5bSX3-Iq2Om8UXkOw3rAZUgKrnVrkwFAmnfzZOBHkY',
  SHEET_NAME: 'Prospection',
  SETTINGS_SHEET: 'Réglages',
  HEADER_ROW: 5,
  FIRST_DATA_ROW: 6,
  SENDER_ALIAS: 'partnership.voiceover@corentin-cugnet.fr',
  SENDER_NAME: 'Corentin Cugnet',
  SENDER_DOMAIN: 'corentin-cugnet.fr',
  IMAGE_FILE_ID: '1nIpD4SHvursmVmFHxvRrwApkOF7sQKOz',
  SAMPLES_URL: 'https://corentinvoice.live/',
  DAILY_LIMIT: 10,
  FOLLOW_UP_1_DAYS: 7,
  FOLLOW_UP_2_DAYS: 14,
  TIME_ZONE: 'Europe/Paris',
  API_URL: 'https://api.anthropic.com/v1/messages',
  API_VERSION: '2023-06-01',
  // À incrémenter à chaque collage d'une nouvelle version du code dans
  // l'éditeur Apps Script. Le rapport quotidien compare cette valeur à la
  // dernière vue pour signaler qu'une mise à jour a eu lieu (et donc vérifier
  // que le comportement correspond bien à ce qui était attendu).
  CODE_VERSION: '2026-12-07-licensing-autonome-2'
});

const VOICE_ID = 'IHngRooVccHyPqB4uQkG';

const MACHINE_HANDLERS = [
  'processProspectionMachine',
  'discoverProspectsDaily',
  'sendDailyReport'
];

// ---------------------------------------------------------------
// RÉGLAGES PAR DÉFAUT (recopiés dans l'onglet « Réglages »)
// ---------------------------------------------------------------

const DEFAULT_SETTINGS = [
  ['MASTER_PAUSE', 'TRUE',
    '⏸ INTERRUPTEUR GÉNÉRAL. TRUE = AUCUN envoi n’est fait par ce moteur, ni premier mail ni relance, même si des lignes sont cochées « Envoyer » ou « À relancer » (la détection des réponses/rebonds continue, sans danger). FALSE = fonctionnement normal selon les autres réglages ci-dessous.'],
  ['AUTO_SEND', 'TRUE',
    'TRUE = les prospects vérifiés sont envoyés sans validation. FALSE = ils sont ajoutés mais non cochés (validation manuelle).'],
  ['DAILY_LIMIT', '100', 'Nombre maximum de premiers e-mails par jour (~100 = quota Gmail personnel via Apps Script).'],
  ['FOLLOWUP_2_ENABLED', 'TRUE', 'TRUE = envoie la relance 2 (J+9) : 2 relances au total (J+4 et J+9), puis arrêt du suivi. FALSE = une seule relance (J+4).'],
  ['QUOTA_RESERVE', '30', 'Quota Gmail gardé en réserve pour tes réponses manuelles : les envois automatiques (1er mail, relances) s’arrêtent quand il reste moins de 20 + cette réserve. Le moteur répartit le quota restant sur les heures restantes de la journée.'],
  ['MAX_SENDS_PER_RUN', '15','Premiers e-mails envoyés au maximum par passage horaire automatique (étale les envois sur la journée au lieu de tout envoyer d’un coup).'],
  ['MAX_FOLLOWUPS_PER_DAY', '10', 'Relances classiques (J+4 / J+9) envoyées au maximum par JOUR (08/11/2026) : les premiers mails restent la priorité, les relances ne prennent que ce plafond. Mettre 0 pour aucune relance, 999 pour ne plus limiter.'],
  ['MAX_FOLLOWUPS_PER_RUN', '10', 'Relances (classiques + intégration) envoyées au maximum par passage horaire automatique. Évite qu’un gros lot de lignes arrivant au même seuil J+X ne parte toutes en rafale le même jour.'],
  ['SEND_DELAY_MS', '18000', 'Délai en millisecondes entre deux envois consécutifs dans un même passage (évite un pattern de rafale/spam). 18000 = 18 secondes.'],
  ['WEEKDAYS_ONLY', 'TRUE', 'TRUE = envois et relances du lundi au vendredi uniquement.'],
  ['SEND_START_HOUR', '9', 'Heure de début des envois (heure de Paris).'],
  ['SEND_END_HOUR', '17', 'Heure de fin des envois (heure de Paris, exclue).'],
  ['MAX_BOUNCES_PAUSE', '3', "Nombre de rebonds sur 3 jours qui met les nouveaux envois en pause."],
  ['EMAIL_VERIFY_ENABLED', 'FALSE',
    'TRUE = chaque e-mail est vérifié via l’API MyEmailVerifier juste avant le premier envoi ; s’il est invalide, aucun envoi n’est fait (évite le rebond). FALSE = aucune vérification, comportement d’avant.'],
  ['EMAIL_STRICT', 'FALSE',
    'FALSE (19/11/2026, option 2) = les adresses « inconnues » ou « greylistées » ne partent plus ; les catch-all partent en fin de file. TRUE = mode strict : seules les adresses confirmées « valides » partent (catch-all exclues aussi).'],
  ['EMAIL_VERIFY_API_KEY', '',
    'Clé API MyEmailVerifier (https://client.myemailverifier.com). Laisser vide pour désactiver même si EMAIL_VERIFY_ENABLED = TRUE.'],
  ['REPLY_AGENT_AUTO_SEND', 'TRUE',
    'TRUE = l’IA envoie elle-même les réponses à confiance élevée (après le délai aléatoire), seules les réponses incertaines passent en validation manuelle. FALSE = TOUTE réponse générée par l’IA reste en brouillon « À valider manuellement », jamais envoyée automatiquement.'],
  ['LICENSING_PAUSE', 'FALSE',
    'FALSE (02/12/2026, Etienne : page licensing + Calendly validés) = réponses licensing actives, en BROUILLON à valider (liens Calendly + page). TRUE = les réponses de type licensing sont repérées, étoilées et listées dans l’onglet Licencings, mais AUCUNE réponse ni brouillon n’est préparé.'],
  ['LICENSING_PAGE_READY', 'TRUE',
    'TRUE (02/12/2026, page licensing validée par Etienne). FALSE = aucune réponse contenant le lien de la page licensing ne part automatiquement.'],
  ['LICENSING_AUTO_SEND', 'TRUE',
    'TRUE (07/12/2026, Etienne : licensing autonome) = les réponses licensing (templates T1 à T7) partent seules (sauf négociation de prix, pourcentage, contrat, exclusivité, NDA, juridique). FALSE = elles restent en brouillon « À valider manuellement ».'],
  ['LICENSING_REMINDER_ENABLED', 'TRUE',
    'TRUE (07/12/2026) = relances automatiques des SaaS licensing intéressés listés dans l’onglet LICENCING SUIVI (colonne « Relance auto » = Prévue) : J+4, J+10, J+21 après notre dernier message, 3 par passage maximum, jours ouvrés 8h-18h. FALSE = aucune relance licensing.'],
  ['REPLY_REPROCESS_EMAILS', '',
    'Liste (virgule) de fragments d’adresse (ex. qiroq, pigentek). Pour chaque correspondant, UNE fois : anciens brouillons du fil supprimés et réponse régénérée avec les nouveaux templates licensing.'],
  ['REPLY_AUTO_FULL', 'TRUE',
    'TRUE = réponses 100 % automatiques (18/11/2026) : toutes les catégories partent seules après un court délai, sauf contrat/exclusivité/montant/pourcentage/NDA/juridique ou confiance < 0.75 (brouillon à valider). FALSE = retour au palier 1 / brouillons.'],
  ['REPLY_AUTO_TIER1', 'FALSE',
    'TRUE = palier 1 (créé le 16/11/2026, DÉSACTIVÉ le soir même par Etienne : on entraîne d\'abord la machine avec des brouillons validés) : l\'IA envoie seule, avec un délai de 60 à 120 min, les refus polis (H) et les simples intérêts licensing (G, lien de la page licensing) à confiance >= 0.85, sans terme contractuel. Tout le reste reste « À valider manuellement ». FALSE = tout en brouillon.'],
  ['REPLY_AUTO_MAX_PER_DAY', '8', 'Palier 1 : nombre maximum de réponses automatiques par jour.'],
  ['REPLY_AUTO_DELAY_MIN', '60', 'Palier 1 : délai minimum (minutes) avant l\'envoi automatique, pour pouvoir annuler.'],
  ['INTEGRATION_REMINDER_ENABLED', 'FALSE',
    'Relances de confirmation d’intégration : désactivées (24/10/2026). Ces relances sont gérées à la main par Etienne. FALSE = aucune relance de ce type.'],
  ['INTEGRATION_REMINDER_J1', '7', 'Jours après leur réponse avant le 1er rappel « où en êtes-vous ? ».'],
  ['INTEGRATION_REMINDER_J2', '14', 'Jours après leur réponse avant le rappel final.'],
  ['TPL_INTEGRATION_FU1',
    'Hi {SAAS} team,\n\nJust checking in — has the integration of my French voice moved ' +
    'forward on your side? Happy to help with anything needed (Voice ID, samples, ' +
    'technical details).\n\nBest,',
    'Relance J+7 après une réponse sans confirmation d’intégration.'],
  ['TPL_INTEGRATION_FU2',
    'Hi {SAAS} team,\n\nFollowing up one last time — is the French voice live yet, or is ' +
    'something blocking the integration on your side? A quick update either way would ' +
    'be great.\n\nBest,',
    'Relance finale J+14 après une réponse sans confirmation d’intégration.'],
  ['TEST_MAX_SENDS', '3', 'Nombre maximum d e-mails réels envoyés par le bouton TEST COMPLET.'],
  ['DISCOVERY_PER_CALL', '3', 'Prospects demandés à Claude par appel.'],
  ['DISCOVERY_MAX_CALLS', '3', 'Nombre d appels de découverte par jour (un segment par appel).'],
  ['MODEL', 'claude-sonnet-5', 'Modèle utilisé pour la découverte.'],
  ['FORMAT_ENABLED', 'TRUE',
    'TRUE = les premiers e-mails reçoivent des mots en gras et 2 émojis. FALSE = texte simple.'],
  ['FORMAT_BOLD', 'French voice-over artist|ElevenLabs Voice ID|technical sheet with audio samples',
    'Expressions mises en gras (première apparition), séparées par |. Doivent exister dans le message.'],
  ['FORMAT_EMOJI_1', '🎙️', 'Émoji placé devant « Corentin AI Voice » dans la signature.'],
  ['FORMAT_EMOJI_2', '🎧', 'Émoji placé devant le premier lien corentinvoice.live du texte.'],
  ['SUBJECT_MAIN', 'Question concerning my voice on your library',
    'Objet des premiers e-mails (Corentin présent, catalogue, import). {SAAS} = nom du SaaS.'],
  ['SUBJECT_NEWSTACK', 'Question concerning my voice on your platform',
    'Objet quand rien n est prouvé sur le SaaS.'],
  ['REPORT_TO', '', 'Adresse du rapport quotidien (vide = compte Google du script).'],
  ['BLOCKLIST_DOMAINS', '', 'Domaines à ne jamais contacter, séparés par des virgules.'],
  ['OPTOUT_LINE', "Looking forward to your reply. Feel free to let me know if you need any more information.",
    'Phrase de clôture insérée à la place de {OPTOUT}.'],
  ['SEGMENT_1', 'API de génération vidéo automatisée (création et rendu programmatique, templates) | English, French', 'Segment | langues/marchés. Un segment par appel, en rotation.'],
  ['SEGMENT_2', 'API vidéo automatisée | German, Dutch, Norwegian, Italian, Spanish', ''],
  ['SEGMENT_3', 'Générateurs de vidéos UGC et publicités avec avatars | English, French, Spanish', ''],
  ['SEGMENT_4', 'Vidéos faceless, Shorts, Reels et TikTok automatisés | English, Turkish, Vietnamese', ''],
  ['SEGMENT_5', 'Texte, article, URL, RSS ou catalogue produit vers vidéo avec voix off | Romanian, Croatian, Malay', ''],
  ['SEGMENT_6', 'Vidéos e-commerce et démonstrations produit avec voix off | Arabic, Hindi, Tamil, Korean', ''],
  ['SEGMENT_7', 'Plateformes avec catalogue de voix TTS ou voice_id ElevenLabs externe | English, French, German', ''],
  // Les 4 modèles ci-dessous sont recopiés mot pour mot depuis la version
  // validée et actuellement live dans l'onglet Réglages (celle testée et
  // approuvée le 11/10). L'ancienne formulation via makeTemplate_() (« I
  // record French voice-overs... in a natural, young and dynamic style »)
  // a été retirée le 12/10 : elle laissait penser au destinataire que
  // Corentin demandait un ajout de sa voix à titre personnel plutôt qu'un
  // partenariat, ce qui créait de la confusion dans les réponses reçues.
  ['TPL_PRESENT',
    'Subject: French voice for {SAAS}\n\nHi {SAAS} team,\n\nI\'m Corentin Cugnet, a French voice-over artist. I noticed my voice is already in your voice library, thank you. I would like to make it easier for your French-speaking users to find it.\n\nCould I send a short sample script or listing assets to help users discover it? I\'ve put a technical sheet with audio samples and my ElevenLabs Voice ID ({VOICE_ID}) at your disposal: {URL}\n\nWho looks after your voice library on your side?\n\n{OPTOUT}\n\nBest,',
    '⚠️ NON UTILISÉ : tout SaaS "Exact confirmé" est banni de tout envoi (voir isPresentBanned_). Conservé pour référence uniquement, ne demande plus de mise en avant. Variables : {SAAS} {VOICE_ID} {URL} {OPTOUT}. Première ligne = Subject:'],
  ['TPL_CATALOG',
    'Subject: Partnership opportunity: French voice for {SAAS}\'s catalog\n\nHi {SAAS} team,\n\nI\'m Corentin Cugnet, a French voice-over artist specialized in social content, ads and short-form videos.\n\nI noticed my voice isn\'t in your voice catalog yet.\nDoes your platform support external or custom voices, such as an ElevenLabs Voice ID?\n\nMy voice, "Corentin, Young & Dynamic," has already been used across 10,000+ projects and SaaS platforms, is available in 15+ languages, and is built to perform at scale. You can find examples, performance highlights and my Voice ID here: {URL}\n\n{OPTOUT}\n\nBest,',
    'Message si le SaaS a un catalogue de voix / ElevenLabs et que Corentin est absent.'],
  ['TPL_IMPORTABLE',
    'Subject: Partnership opportunity: listing my French voice on {SAAS}\n\nHi {SAAS} team,\n\nI\'m Corentin Cugnet, a French voice-over artist specialized in social content, ads and short-form videos.\n\nI saw that your platform accepts external ElevenLabs voices — would it be possible to list mine as a preset for your French-speaking users?\n\nMy voice, "Corentin, Young & Dynamic," has already been used across 10,000+ projects and SaaS platforms, is available in 15+ languages, and is built to perform at scale. You can find examples, performance highlights and my Voice ID here: {URL}\n\n{OPTOUT}\n\nBest,',
    'Message si le SaaS accepte un voice_id externe.'],
  ['TPL_NEWSTACK',
    'Subject: Partnership opportunity: French voice for {SAAS}\n\nHi {SAAS} team,\n\nI\'m Corentin Cugnet, a French voice-over artist specialized in social content, ads and short-form videos.\n\nI didn\'t find my voice available on your platform yet. Does your platform support external or custom voices, such as an ElevenLabs Voice ID?\n\nMy voice, "Corentin, Young & Dynamic," has already been used across 10,000+ projects and SaaS platforms, is available in 15+ languages, and is built to perform at scale. You can find examples, performance highlights and my Voice ID here: {URL}\n\n{OPTOUT}\n\nBest,',
    'Message si rien n est prouvé sur le SaaS.'],
  ['FU1_LIBRARY',
    [
      'Hi {SAAS} team,',
      '',
      'I contacted you a few days ago regarding my French voice in {SAAS}\'s voice library. It\'s still not available there.',
      '',
      'Is it possible to integrate it on your side? It\'s already used in several SaaS voice libraries. The technical sheet with audio samples is here: {URL}',
      '',
      'Best,'
    ].join('\n'),
    'Relance 1 (J+4) : catalogue confirmé ou import possible.'],
  ['FU1_PLATFORM',
    [
      'Hi {SAAS} team,',
      '',
      'I contacted you a few days ago regarding the use of my French voice on {SAAS}.',
      '',
      'Is it possible to add an external voice on your side, such as an ElevenLabs Voice ID? The technical sheet with audio samples is here: {URL}',
      '',
      'Best,'
    ].join('\n'),
    'Relance 1 (J+4) : rien n est prouvé sur le SaaS.'],
  ['FU1_PRESENT',
    [
      'Hi {SAAS} team,',
      '',
      'Just a quick follow-up on my previous message.',
      '',
      'Best,'
    ].join('\n'),
    '⚠️ NON UTILISÉ : tout SaaS "Exact confirmé" est banni de toute relance (voir isPresentBanned_). Conservé pour référence uniquement.'],
  ['FU2_LIBRARY',
    [
      'Hi {SAAS} team,',
      '',
      'I haven\'t had a reply to my previous messages regarding my French voice in your library.',
      '',
      'Is integration possible, or is something blocking it on your side? A one-line answer is enough. If it\'s not a fit, just let me know and I won\'t write again.',
      '',
      'Best,'
    ].join('\n'),
    'Relance 2 (J+9) : catalogue confirmé ou import possible.'],
  ['FU2_PLATFORM',
    [
      'Hi {SAAS} team,',
      '',
      'I haven\'t had a reply to my previous messages regarding the use of my French voice on {SAAS}.',
      '',
      'Is integration possible, or is something blocking it on your side? A one-line answer is enough. If it\'s not a fit, just let me know and I won\'t write again.',
      '',
      'Best,'
    ].join('\n'),
    'Relance 2 (J+9) : rien n est prouvé sur le SaaS.'],
  ['FU2_PRESENT',
    [
      'Hi {SAAS} team,',
      '',
      'Last follow-up from me.',
      '',
      'Best,'
    ].join('\n'),
    '⚠️ NON UTILISÉ : tout SaaS "Exact confirmé" est banni de toute relance (voir isPresentBanned_). Conservé pour référence uniquement.']
];

let SETTINGS_CACHE_ = null;
let LAST_RAW_ = '';

function getSettingsMap_() {
  // Pas de cache entre exécutions : Apps Script peut parfois réutiliser une
  // instance "chaude" d'un passage à l'autre, ce qui faisait relire une
  // ancienne valeur de réglage (ex. un ancien texte de mail ou MASTER_PAUSE
  // resté sur l'ancienne valeur). On relit systématiquement la feuille pour
  // être toujours à jour — le coût est négligeable face à la fiabilité.
  const map = {};

  DEFAULT_SETTINGS.forEach(function (item) {
    map[item[0]] = String(item[1]);
  });

  try {
    const sheet = SpreadsheetApp
      .openById(CONFIG.SPREADSHEET_ID)
      .getSheetByName(CONFIG.SETTINGS_SHEET);

    if (sheet && sheet.getLastRow() > 1) {
      sheet
        .getRange(2, 1, sheet.getLastRow() - 1, 2)
        .getValues()
        .forEach(function (line) {
          const key = String(line[0] || '').trim();
          const value = line[1];

          if (key && value !== '' && value !== null) {
            map[key] = String(value);
          }
        });
    }
  } catch (error) {
    console.log('Réglages illisibles, valeurs par défaut : ' + safeError_(error));
  }

  SETTINGS_CACHE_ = map;
  return map;
}

function getSetting_(key) {
  const value = getSettingsMap_()[key];
  return value === undefined ? '' : value;
}

function getNumberSetting_(key, fallback) {
  const number = Number(String(getSetting_(key)).replace(',', '.'));
  return isFinite(number) && String(getSetting_(key)).trim() !== ''
    ? number
    : fallback;
}

function getBoolSetting_(key) {
  return /^(true|vrai|oui|yes|1)$/i.test(String(getSetting_(key)).trim());
}

function getSegments_() {
  const map = getSettingsMap_();

  return Object.keys(map)
    .filter(function (key) { return /^SEGMENT_\d+$/.test(key) && map[key]; })
    .sort(function (a, b) {
      return Number(a.split('_')[1]) - Number(b.split('_')[1]);
    })
    .map(function (key) {
      const parts = String(map[key]).split('|');
      return {
        label: parts[0].trim(),
        languages: (parts[1] || 'English').trim()
      };
    });
}

function setupSettingsSheet() {
  const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  let sheet = ss.getSheetByName(CONFIG.SETTINGS_SHEET);

  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.SETTINGS_SHEET);
    sheet.getRange(1, 1, 1, 3)
      .setValues([['Clé', 'Valeur', 'Aide']])
      .setFontWeight('bold');
    sheet.setColumnWidth(1, 200);
    sheet.setColumnWidth(2, 700);
    sheet.setColumnWidth(3, 420);
  }

  const existing = {};

  if (sheet.getLastRow() > 1) {
    sheet
      .getRange(2, 1, sheet.getLastRow() - 1, 1)
      .getValues()
      .forEach(function (line) {
        existing[String(line[0]).trim()] = true;
      });
  }

  const missing = DEFAULT_SETTINGS.filter(function (item) {
    return !existing[item[0]];
  });

  if (missing.length) {
    const start = Math.max(sheet.getLastRow(), 1) + 1;

    sheet
      .getRange(start, 1, missing.length, 3)
      .setValues(missing.map(function (item) {
        return [item[0], item[1], item[2]];
      }));
  }

  sheet.getRange('B:B').setWrap(true).setVerticalAlignment('top');
  sheet.getRange('A:A').setVerticalAlignment('top');
  sheet.setFrozenRows(1);

  SETTINGS_CACHE_ = null;

  return missing.length;
}

// ---------------------------------------------------------------
// MENU ET ACTIVATION
// ---------------------------------------------------------------

function onOpen() {
  const ui = getUiSafely_();

  if (!ui) {
    console.log(
      'Ouvrez ou actualisez le Google Sheets pour afficher le menu Prospection.'
    );
    return;
  }

  ui.createMenu('Prospection')
    .addItem('🚀 LANCER LA MACHINE (recherche + mails + envoi)', 'launchMachine')
    .addItem('Actualiser l’onglet Rapport (data complète)', 'refreshReportTab')
    .addItem('Test limité (quelques e-mails)', 'runFullTest')
    .addSeparator()
    .addItem('Vérifier et activer', 'setupProspectionMachine')
    .addItem('Enregistrer la clé API Claude', 'saveApiKey')
    .addItem('Créer / réparer l’onglet Réglages', 'setupSettingsMenu')
    .addSeparator()
    .addItem('Découvrir des prospects maintenant', 'discoverProspectsNow')
    .addItem('Envoyer le rapport maintenant', 'sendDailyReportNow')
    .addItem('TEST : envoyer une réponse licencing à moi', 'testerReponseLicencing')
    .addItem('ENVOI LICENCING : 5 propositions (lundi 8h-19h)', 'envoyerLicencingLundi_')
    .addItem(
      'Mettre en file les « À contacter » avec e-mail valide',
      'queueValidRows'
    )
    .addSeparator()
    .addItem('Compléter les messages courts', 'prepareMissingMessages')
    .addItem(
      'Actualiser les messages non envoyés',
      'refreshUnsentMessages'
    )
    .addItem('Envoyer un test', 'sendTestEmail')
    .addItem('Traiter la file maintenant', 'processProspectionMachineNow')
    .addItem(
      '🤝 Déplacer les partenaires confirmés maintenant',
      'migratePartnersNow'
    )
    .addItem(
      '✅ Appliquer les cases cochées (relances ID + partenariat) maintenant',
      'appliquerCasesPartenariatNow'
    )
    .addItem(
      '⚡ Activer l’envoi au clic des cases (une seule fois)',
      'activerEnvoiAuClic'
    )
    .addSeparator()
    .addItem('Désactiver la machine', 'disableProspectionMachine')
    .addSeparator()
    .addItem('🛡️ Activer le CONTRÔLE TOTAL (watchdog + tous moteurs)', 'activerControleTotal')
    .addSeparator()
    .addItem('— Opportunités (moteur indépendant) —', 'noopOppMenuLabel_')
    .addItem('🧭 Activer le moteur Opportunités', 'setupOpportunitesMachine')
    .addItem(
      'Mettre en file les « À contacter » (Opportunités)',
      'queueOppValidRows'
    )
    .addItem('Envoyer un test (Opportunités)', 'sendTestEmailOpp')
    .addItem(
      'Traiter la file Opportunités maintenant',
      'processOpportunitesMachineNow'
    )
    .addItem('Désactiver le moteur Opportunités', 'disableOpportunitesMachine')
    .addSeparator()
    .addItem('— Réponse automatique IA (SaaS) —', 'noopReplyAgentMenuLabel_')
    .addItem(
      '1️⃣ Ignorer les réponses déjà reçues (à faire AVANT activation)',
      'skipExistingRepliesNow_'
    )
    .addItem('2️⃣ Activer la réponse automatique IA', 'setupReplyAgentMachine')
    .addItem('🧪 Tester une réponse IA (sans envoi)', 'testReplyAgent')
    .addItem('Traiter les réponses maintenant', 'processReplyAgentMachineNow')
    .addItem('Désactiver la réponse automatique IA', 'disableReplyAgentMachine')
    .addToUi();
}

// Élément de menu purement visuel (séparateur de section) : ne fait rien.
function noopReplyAgentMenuLabel_() {
  notify_(
    'Ceci est un séparateur de menu. Utilisez les éléments juste en dessous ' +
    'pour piloter la réponse automatique IA aux prospects SaaS qui ont répondu.'
  );
}

// Élément de menu purement visuel (séparateur de section) : ne fait rien.
function noopOppMenuLabel_() {
  notify_(
    'Ceci est un séparateur de menu. Utilisez les éléments juste en dessous ' +
    'pour piloter le moteur Opportunités (séparé du moteur SaaS principal).'
  );
}

function setupSettingsMenu() {
  const added = setupSettingsSheet();

  notify_(
    added
      ? 'Onglet Réglages prêt (' + added + ' réglage(s) ajouté(s)).'
      : 'Onglet Réglages déjà complet.'
  );
}

function saveApiKey() {
  const ui = getUiSafely_();

  if (!ui) {
    throw new Error('Utilisez le menu Prospection du Google Sheets.');
  }

  const answer = ui.prompt(
    'Clé API Claude',
    'Collez votre clé API Anthropic. Elle est stockée dans les propriétés ' +
    'du script, pas dans le Sheet.',
    ui.ButtonSet.OK_CANCEL
  );

  if (answer.getSelectedButton() !== ui.Button.OK) return;

  const key = String(answer.getResponseText() || '').trim();

  if (!/^sk-ant-/.test(key)) {
    ui.alert('Clé non reconnue (elle doit commencer par sk-ant-). Rien enregistré.');
    return;
  }

  PropertiesService.getScriptProperties().setProperty('ANTHROPIC_API_KEY', key);
  ui.alert('Clé API enregistrée.');
}

function installTriggers_() {
  removeMachineTriggers_();

  ScriptApp.newTrigger('processProspectionMachine')
    .timeBased()
    .everyHours(1)
    .create();

  ScriptApp.newTrigger('discoverProspectsDaily')
    .timeBased()
    .atHour(6)
    .everyDays(1)
    .inTimezone(CONFIG.TIME_ZONE)
    .create();

  ScriptApp.newTrigger('sendDailyReport')
    .timeBased()
    .atHour(8)
    .everyDays(1)
    .inTimezone(CONFIG.TIME_ZONE)
    .create();
}

function setupProspectionMachine() {
  assertSenderAlias_();
  setupSettingsSheet();
  assertRequiredHeaders_();
  installTriggers_();

  const hasKey = !!PropertiesService
    .getScriptProperties()
    .getProperty('ANTHROPIC_API_KEY');

  const weekdaysOnly = getBoolSetting_('WEEKDAYS_ONLY');
  const startHour = getNumberSetting_('SEND_START_HOUR', 9);
  const endHour = getNumberSetting_('SEND_END_HOUR', 17);

  notify_(
    'Machine activée : découverte à 6h, rapport à 8h, envois et relances ' +
    'chaque heure (' + (weekdaysOnly ? 'lun-ven' : '7j/7') + ', ' +
    startHour + 'h-' + endHour + 'h). ' +
    'Envoi automatique : ' + (getBoolSetting_('AUTO_SEND') ? 'OUI' : 'NON') + '. ' +
    'Limite : ' + getNumberSetting_('DAILY_LIMIT', CONFIG.DAILY_LIMIT) +
    ' premiers e-mails par jour.' +
    (hasKey
      ? ''
      : ' ATTENTION : clé API Claude absente, la découverte ne fonctionnera pas ' +
        '(menu Prospection > Enregistrer la clé API Claude).')
  );
}

function disableProspectionMachine() {
  removeMachineTriggers_();

  notify_(
    'Machine désactivée. Aucun traitement automatique ne sera lancé.'
  );
}

function removeMachineTriggers_() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (MACHINE_HANDLERS.indexOf(trigger.getHandlerFunction()) !== -1) {
      ScriptApp.deleteTrigger(trigger);
    }
  });
}

// ---------------------------------------------------------------
// OUTILS MANUELS
// ---------------------------------------------------------------

function sendTestEmail() {
  assertSenderAlias_();

  const recipient = Session.getEffectiveUser().getEmail();

  if (!isValidEmail_(recipient)) {
    throw new Error(
      "Impossible d'identifier votre adresse Google pour le test."
    );
  }

  const draft = parseDraft_(
    buildInitialDraft_({
      'Nom du SaaS': 'Test SaaS',
      'Corentin': 'Catalogue ElevenLabs',
      'Preuve ElevenLabs': 'Voice ID ElevenLabs accepté'
    })
  );

  GmailApp.sendEmail(
    recipient,
    '[TEST] ' + draft.subject,
    draft.body,
    initialMailOptions_(draft.body)
  );

  notify_(
    'Test envoyé à ' + recipient +
    '. Vérifiez aussi le dossier spam.'
  );
}

function prepareMissingMessages() {
  assertRequiredHeaders_();

  const context = getContext_();
  let prepared = 0;

  context.rows.forEach(function (row, index) {
    if (
      !row['Nom du SaaS'] ||
      row['Date envoi'] ||
      row['Message de contact']
    ) {
      return;
    }

    writeFields_(
      context,
      CONFIG.FIRST_DATA_ROW + index,
      {
        'Message de contact': buildInitialDraft_(row)
      }
    );

    prepared++;
  });

  notify_(
    prepared
      ? prepared + ' message(s) court(s) ajouté(s).'
      : 'Aucun message manquant.'
  );
}

// Remplace les messages non envoyés après confirmation.
// Cette fonction ne lance aucun envoi.
function refreshUnsentMessages() {
  const ui = getUiSafely_();

  if (!ui) {
    throw new Error(
      'Pour remplacer les anciens messages avec confirmation, ' +
      'utilisez le menu Prospection du Google Sheets. ' +
      'Aucun message modifié.'
    );
  }

  const auto = getBoolSetting_('AUTO_SEND');

  const answer = ui.alert(
    'Actualiser les messages',
    'Remplacer tous les messages non envoyés, ' +
    'y compris vos textes personnalisés ? ' +
    (auto
      ? 'Les cases Envoyer ne sont pas modifiées (envoi automatique actif).'
      : 'Les cases Envoyer seront décochées pour permettre une relecture.'),
    ui.ButtonSet.YES_NO
  );

  if (answer !== ui.Button.YES) return;

  const lock = LockService.getScriptLock();

  if (!lock.tryLock(30000)) {
    throw new Error(
      'Traitement en cours. Réessayez ensuite.'
    );
  }

  let count = 0;

  try {
    assertRequiredHeaders_();

    const context = getContext_();

    context.rows.forEach(function (row, index) {
      if (!row['Nom du SaaS'] || row['Date envoi']) {
        return;
      }

      if (isPresentBanned_(row)) {
        writeFields_(context, CONFIG.FIRST_DATA_ROW + index, {
          'Envoyer': false,
          'Statut prospection': 'Banni — voix déjà présente',
          'État envoi': 'Banni — voix déjà présente chez ce SaaS, aucun contact autorisé'
        });
        return;
      }

      const fields = {
        'Message de contact': buildInitialDraft_(row)
      };

      if (!auto) fields['Envoyer'] = false;

      writeFields_(context, CONFIG.FIRST_DATA_ROW + index, fields);

      count++;
    });
  } finally {
    lock.releaseLock();
  }

  ui.alert(count + ' messages actualisés.');
}

// Coche « Envoyer » sur les lignes « À contacter » qui ont un vrai e-mail.
function queueValidRows() {
  const ui = getUiSafely_();

  assertRequiredHeaders_();

  const context = getContext_();
  const candidates = [];

  context.rows.forEach(function (row, index) {
    if (
      row['Nom du SaaS'] &&
      !row['Date envoi'] &&
      row['Envoyer'] !== true &&
      String(row['Statut prospection']).trim() === 'À contacter' &&
      isValidEmail_(String(row['Email public'] || '').trim()) &&
      !isPresentBanned_(row)
    ) {
      candidates.push(index);
    }
  });

  if (!candidates.length) {
    notify_('Aucune ligne « À contacter » avec e-mail valide.');
    return;
  }

  if (ui) {
    const answer = ui.alert(
      'Mettre en file',
      candidates.length + ' ligne(s) seront cochées « Envoyer » et ' +
      'traitées dans la limite quotidienne. Ces adresses viennent de ' +
      'recherches précédentes : vérifiez-les si besoin. Continuer ?',
      ui.ButtonSet.YES_NO
    );

    if (answer !== ui.Button.YES) return;
  }

  candidates.forEach(function (index) {
    writeFields_(context, CONFIG.FIRST_DATA_ROW + index, {
      'Envoyer': true
    });
  });

  notify_(candidates.length + ' ligne(s) mises en file.');
}

// ---------------------------------------------------------------
// HISTORIQUE (une ligne par lancement, recherche auto ou envoi auto)
// ---------------------------------------------------------------

const HISTORY_HEADERS = ['Date', 'Type', 'Durée (s)', 'Candidats proposés', 'Ajoutés',
  'Écartés', 'E-mails trouvés', 'Messages remplacés', 'Mis en file', 'Envoyés',
  'Relances envoyées', 'Nouvelles réponses', 'Rebonds (3 j)', 'Notes / erreurs'];

function logHistory_(type, f) {
  try {
    const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    let sheet = ss.getSheetByName('Historique');

    if (!sheet) {
      sheet = ss.insertSheet('Historique');
      sheet.getRange(1, 1, 1, HISTORY_HEADERS.length)
        .setValues([HISTORY_HEADERS])
        .setFontWeight('bold');
      sheet.setFrozenRows(1);
    }

    const line = [
      fmtDate_(new Date()), type, f.seconds || 0, f.proposed || 0, f.added || 0,
      f.rejected || 0, f.enriched || 0, f.refreshed || 0, f.queued || 0, f.sent || 0,
      f.followUps || 0, f.replies || 0, f.bounces || 0,
      reportCell_(String(f.notes || '').slice(0, 500))
    ];

    sheet.getRange(Math.max(sheet.getLastRow(), 1) + 1, 1, 1, line.length).setValues([line]);
  } catch (error) {
    console.log('Historique impossible : ' + safeError_(error));
  }
}

function counters_(context) {
  const c = { sent: 0, fu: 0, replies: 0 };

  context.rows.forEach(function (row) {
    if (row['Date envoi']) c.sent++;
    if (row['Relance 1 envoyée']) c.fu++;
    if (row['Relance 2 envoyée']) c.fu++;
    if (row['Dernière réponse']) c.replies++;
  });

  return c;
}

function saveLastTest_(run) {
  let json = JSON.stringify(run);

  if (json.length > 8500) {
    (run.phases || []).forEach(function (phase) {
      phase.detail = String(phase.detail || '').slice(0, 80);
    });
    json = JSON.stringify(run);
  }

  if (json.length > 8500) {
    run.sent = run.sent.slice(0, 10);
    run.queued = run.queued.slice(0, 10);
    json = JSON.stringify(run);
  }

  PropertiesService.getScriptProperties().setProperty('LAST_TEST', json);
}

// ---------------------------------------------------------------
// BOUTON UNIQUE : LANCER LA MACHINE
// ---------------------------------------------------------------

function setSetting_(key, value) {
  const sheet = SpreadsheetApp
    .openById(CONFIG.SPREADSHEET_ID)
    .getSheetByName(CONFIG.SETTINGS_SHEET);

  if (!sheet || sheet.getLastRow() < 2) return;

  const keys = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();

  for (let i = 0; i < keys.length; i++) {
    if (String(keys[i][0]).trim() === key) {
      sheet.getRange(i + 2, 2).setValue(value);
      break;
    }
  }

  SETTINGS_CACHE_ = null;
}

// Cherche l'e-mail public sur le site des prospects « À contacter » qui n'en ont pas.
function enrichEmails_(context, budgetMs) {
  const started = Date.now();
  const result = { found: [], missing: [], tried: 0 };
  const props = PropertiesService.getScriptProperties();

  // Mémoire des sites déjà essayés (7 jours) pour ne pas retester toujours les mêmes.
  let tried = {};

  try {
    tried = JSON.parse(props.getProperty('ENRICH_TRIED') || '{}');
  } catch (error) {
    tried = {};
  }

  const weekAgo = Date.now() - 7 * 86400000;

  for (let i = 0; i < context.rows.length; i++) {
    if (Date.now() - started > budgetMs) break;

    const row = context.rows[i];

    if (!row['Nom du SaaS'] || row['Date envoi']) continue;
    if (String(row['Statut prospection']).trim() !== 'À contacter') continue;
    if (isValidEmail_(String(row['Email public'] || '').trim())) continue;

    const site = String(row['Site'] || '').trim();

    if (!hostOf_(site)) continue;

    const memoryKey = normalizeName_(row['Nom du SaaS']);

    if (tried[memoryKey] && tried[memoryKey] > weekAgo) continue;

    tried[memoryKey] = Date.now();
    result.tried++;

    const contact = String(row['Page de contact'] || '').trim();
    const email = findEmailOnSite_(site, /^https?:\/\//i.test(contact) ? contact : '');

    if (!email) {
      result.missing.push(String(row['Nom du SaaS']));
      continue;
    }

    writeFields_(context, CONFIG.FIRST_DATA_ROW + i, { 'Email public': email });
    result.found.push({ name: String(row['Nom du SaaS']), email: email });
  }

  Object.keys(tried).forEach(function (key) {
    if (tried[key] < Date.now() - 14 * 86400000) delete tried[key];
  });

  props.setProperty('ENRICH_TRIED', JSON.stringify(tried));

  return result;
}

// Routine du matin : compléter les e-mails, remplacer les anciens messages,
// mettre en file (si envoi automatique actif).
function prepareBaseDaily_() {
  assertRequiredHeaders_();

  const context = getContext_();
  const enriched = enrichEmails_(context, 50000);

  refreshOldMessages_(context);

  if (getBoolSetting_('AUTO_SEND')) queueEligibleRows_(context, false);

  return enriched;
}

// Remplace les anciens messages (signés Etienne, chiffres non validés) avant envoi.
function refreshOldMessages_(context) {
  let count = 0;

  context.rows.forEach(function (row, index) {
    if (!row['Nom du SaaS'] || row['Date envoi']) return;

    const currentMessage = String(row['Message de contact'] || '');

    if (
      /French voice-over artist/i.test(currentMessage) &&
      !/^Subject:\s*French voice for/i.test(currentMessage)
    ) {
      return;
    }

    writeFields_(context, CONFIG.FIRST_DATA_ROW + index, {
      'Message de contact': buildInitialDraft_(row)
    });

    count++;
  });

  return count;
}

function sendQueued_(context, run) {
  // Pause automatique sur rebonds retirée (2026-10-11) : la vérification
  // MyEmailVerifier avant envoi (verifyEmailAddress_) protège désormais
  // contre les rebonds. Le compteur reste informatif dans le rapport.
  if (recentBounceCount_(context) >= getNumberSetting_('MAX_BOUNCES_PAUSE', 3)) {
    run.notes.push(
      'ℹ ' + recentBounceCount_(context) + ' rebond(s) récent(s) — envois non suspendus ' +
      '(vérification d’adresse active).'
    );
  }

  const before = context.rows.map(function (row) { return !!row['Date envoi']; });

  processInitialQueue_(context);

  context.rows.forEach(function (row, index) {
    if (!before[index] && row['Date envoi']) {
      run.sent.push({
        name: String(row['Nom du SaaS']),
        email: String(row['Email public']),
        state: String(row['État envoi'] || '')
      });
    }
  });
}

function launchMachine() {
  const ui = getUiSafely_();
  const limit = getNumberSetting_('DAILY_LIMIT', CONFIG.DAILY_LIMIT);

  if (getBoolSetting_('MASTER_PAUSE')) {
    notify_(
      '⏸ Pause générale active (MASTER_PAUSE = TRUE dans Réglages) : aucun ' +
      'mail ne sera envoyé, ni premier contact ni relance. Repassez ' +
      'MASTER_PAUSE à FALSE dans l’onglet Réglages pour relancer les envois.'
    );
    return;
  }

  if (ui) {
    const answer = ui.alert(
      '🚀 LANCER LA MACHINE',
      'La machine va maintenant : 1) chercher les e-mails manquants et remplacer ' +
      'les anciens messages non envoyés par le nouveau modèle, 2) ENVOYER jusqu’à ' +
      limit + ' e-mails réels aujourd’hui (même hors horaires), 3) chercher de ' +
      'nouveaux prospects et envoyer pour compléter, 4) s’activer en automatique ' +
      '(recherche à 6h, envois lun-ven 9h-17h, relances J+4 et J+9, rapport à 8h). ' +
      'Continuer ?',
      ui.ButtonSet.YES_NO
    );

    if (answer !== ui.Button.YES) return;
  }

  const lock = LockService.getScriptLock();

  if (!lock.tryLock(30000)) {
    throw new Error('Traitement en cours. Réessayez ensuite.');
  }

  const started = Date.now();

  const run = {
    date: new Date().toISOString(),
    queued: [],
    sent: [],
    notes: [],
    phases: [],
    seconds: 0
  };

  function mark(name, t0, result, detail) {
    run.phases.push({
      name: name,
      seconds: Math.round((Date.now() - t0) / 1000),
      result: String(result || ''),
      detail: String(detail || '').slice(0, 300)
    });
  }

  function sentNames(from) {
    return run.sent.slice(from).map(function (item) { return item.name; }).join(', ');
  }

  const history = { proposed: 0, added: 0, rejected: 0, enriched: 0, refreshed: 0,
    followUps: 0, replies: 0 };

  try {
    let t = Date.now();

    assertSenderAlias_();
    setupSettingsSheet();
    assertRequiredHeaders_();
    setSetting_('AUTO_SEND', 'TRUE');
    installTriggers_();

    mark('0. Activation', t, 'AUTO_SEND = TRUE, 3 déclencheurs créés', '');

    const hasKey = !!PropertiesService
      .getScriptProperties()
      .getProperty('ANTHROPIC_API_KEY');

    let context = getContext_();
    const c0 = counters_(context);

    // Phase 1 : suivi
    t = Date.now();
    detectReplies_(context);
    detectBounces_(context);
    processFollowUps_(context);
    processIntegrationReminders_(context);

    const c1 = counters_(context);

    history.followUps = c1.fu - c0.fu;
    history.replies = c1.replies - c0.replies;

    mark('1. Suivi (réponses, rebonds, relances)', t,
      'Réponses détectées : ' + history.replies +
      ' | Relances envoyées : ' + history.followUps +
      ' | Rebonds (3 j) : ' + recentBounceCount_(context), '');

    // Phase 2 : e-mails manquants
    t = Date.now();

    const enriched = enrichEmails_(context, 45000);
    history.enriched = enriched.found.length;

    mark('2. E-mails manquants (pages des sites)', t,
      'Trouvés : ' + enriched.found.length + ' sur ' + enriched.tried + ' recherchés',
      'Trouvés : ' + (enriched.found.map(function (item) {
        return item.name + ' <' + item.email + '>';
      }).join(', ') || 'aucun') +
      ' | Introuvables : ' + (enriched.missing.join(', ') || 'aucun'));

    // Phase 3 : messages
    t = Date.now();
    history.refreshed = refreshOldMessages_(context);
    mark('3. Messages', t, history.refreshed + ' ancien(s) message(s) remplacé(s)', '');

    // Phase 4 : envoi sur la base existante
    t = Date.now();

    const queued1 = queueEligibleRows_(context, false);
    const from1 = run.sent.length;

    run.queued = queued1.slice();
    sendQueued_(context, run);

    mark('4. Mise en file + envoi (base existante)', t,
      'En file : ' + queued1.length + ' | Envoyés : ' + (run.sent.length - from1),
      sentNames(from1));

    // Phase 5 et 6 : nouveaux prospects si le quota du jour n'est pas atteint
    const remaining = limit - countInitialSendsToday_(context);

    if (remaining <= 0) {
      mark('5. Découverte (nouveaux prospects)', Date.now(), 'Ignorée', 'Quota du jour atteint.');
    } else if (!hasKey) {
      mark('5. Découverte (nouveaux prospects)', Date.now(), 'Ignorée', 'Clé API Claude absente.');
    } else if (Date.now() - started > 150000) {
      mark('5. Découverte (nouveaux prospects)', Date.now(), 'Ignorée',
        'Temps insuffisant : reprise automatique à 6h.');
    } else {
      t = Date.now();

      let summary = null;

      try {
        summary = discoverProspects_(70000);
      } catch (error) {
        saveDiscoveryFailure_(error);
        run.notes.push('Découverte : ' + safeError_(error));
      }

      if (summary) {
        history.proposed = summary.proposed || 0;
        history.added = summary.added.length;
        history.rejected = summary.rejected.length;
      }

      mark('5. Découverte (nouveaux prospects)', t,
        summary
          ? 'Proposés : ' + summary.proposed + ' | Ajoutés : ' + summary.added.length +
            ' | Écartés : ' + summary.rejected.length
          : 'Échec',
        summary
          ? 'Ajoutés : ' + (summary.added.join(', ') || 'aucun') +
            ' | Écartés : ' + (summary.rejected.join(' ; ') || 'aucun') +
            (summary.errors.length ? ' | Erreurs : ' + summary.errors.join(' | ') : '')
          : run.notes[run.notes.length - 1]);

      t = Date.now();
      context = getContext_();

      const queued2 = queueEligibleRows_(context, true);
      const from2 = run.sent.length;

      run.queued = run.queued.concat(queued2);
      sendQueued_(context, run);

      mark('6. Mise en file + envoi (nouveaux prospects)', t,
        'En file : ' + queued2.length + ' | Envoyés : ' + (run.sent.length - from2),
        sentNames(from2));
    }

    if (!run.sent.length) {
      run.notes.push(
        'Aucun e-mail envoyé : pas de prospect avec e-mail vérifié pour le moment. ' +
        'La machine continue automatiquement (recherche à 6h, envois lun-ven 9h-17h).'
      );
    }

    run.seconds = Math.round((Date.now() - started) / 1000);

    saveLastTest_(run);

    logHistory_('Lancement', {
      seconds: run.seconds,
      proposed: history.proposed,
      added: history.added,
      rejected: history.rejected,
      enriched: history.enriched,
      refreshed: history.refreshed,
      queued: run.queued.length,
      sent: run.sent.length,
      followUps: history.followUps,
      replies: history.replies,
      bounces: recentBounceCount_(context),
      notes: run.notes.join(' | ')
    });

    writeReportTab_();
  } finally {
    lock.releaseLock();
  }

  notify_(
    'Machine lancée et active en automatique (' + run.seconds + ' s). ' +
    'E-mails envoyés maintenant : ' + run.sent.length +
    (run.sent.length
      ? ' (' + run.sent.map(function (item) { return item.name; }).join(', ') + ')'
      : '') +
    '. Détail par phase dans l’onglet « Rapport », historique dans « Historique ».' +
    (run.notes.length ? ' Notes : ' + run.notes.join(' | ') : '')
  );
}

// ---------------------------------------------------------------
// TEST COMPLET (3 étapes) + ONGLET RAPPORT
// ---------------------------------------------------------------

// Lignes « À contacter » avec e-mail valide à cocher « Envoyer ».
// onlyAutoAdded = true : uniquement les prospects ajoutés par la découverte.
function queueEligibleRows_(context, onlyAutoAdded) {
  const names = [];

  context.rows.forEach(function (row, index) {
    if (!row['Nom du SaaS'] || row['Date envoi']) return;
    if (String(row['Statut prospection']).trim() !== 'À contacter') return;
    if (!isValidEmail_(String(row['Email public'] || '').trim())) return;

    if (
      onlyAutoAdded &&
      !/^Ajouté automatiquement/.test(String(row['Notes / prochaine action'] || ''))
    ) {
      return;
    }

    if (row['Envoyer'] !== true) {
      writeFields_(context, CONFIG.FIRST_DATA_ROW + index, { 'Envoyer': true });
    }

    names.push(row['Nom du SaaS']);
  });

  return names;
}

function runFullTest() {
  const ui = getUiSafely_();
  const cap = getNumberSetting_('TEST_MAX_SENDS', 3);

  if (getBoolSetting_('MASTER_PAUSE')) {
    notify_(
      '⏸ Pause générale active (MASTER_PAUSE = TRUE dans Réglages) : aucun ' +
      'mail ne sera envoyé. Repassez MASTER_PAUSE à FALSE dans l’onglet ' +
      'Réglages pour tester des envois réels.'
    );
    return;
  }

  if (ui) {
    const answer = ui.alert(
      'TEST COMPLET',
      'Ce test va : 1) chercher de nouveaux prospects, 2) mettre en file les ' +
      'prospects ajoutés automatiquement qui ont un e-mail vérifié, ' +
      '3) ENVOYER jusqu’à ' + cap + ' e-mail(s) réel(s) maintenant, sans ' +
      'attendre les horaires. Un onglet « Rapport » sera ensuite créé. Continuer ?',
      ui.ButtonSet.YES_NO
    );

    if (answer !== ui.Button.YES) return;
  }

  const lock = LockService.getScriptLock();

  if (!lock.tryLock(30000)) {
    throw new Error('Traitement en cours. Réessayez ensuite.');
  }

  const started = Date.now();

  const test = {
    date: new Date().toISOString(),
    queued: [],
    sent: [],
    notes: [],
    seconds: 0
  };

  try {
    assertSenderAlias_();
    assertRequiredHeaders_();

    // Étape 1 : découverte
    try {
      discoverProspects_();
    } catch (error) {
      saveDiscoveryFailure_(error);
      test.notes.push('Découverte : ' + safeError_(error));
    }

    // Étape 2 : mise en file
    const context = getContext_();

    detectReplies_(context);
    detectBounces_(context);

    test.queued = queueEligibleRows_(context, true);

    // Étape 3 : envoi (limité par TEST_MAX_SENDS)
    const before = context.rows.map(function (row) {
      return !!row['Date envoi'];
    });

    // Le test manuel (bouton "Test complet") n'est PAS bloqué par la pause
    // automatique anti-rebonds : il est déclenché à la main, volontairement,
    // et limité à TEST_MAX_SENDS (3 par défaut) — le risque est donc maîtrisé,
    // contrairement au moteur automatique horaire qui, lui, reste protégé.
    if (recentBounceCount_(context) >= getNumberSetting_('MAX_BOUNCES_PAUSE', 3)) {
      test.notes.push(
        'ℹ Pause anti-rebonds automatique normalement active (ignorée pour ce test manuel, max ' +
        cap + ' envoi(s)).'
      );
    }

    processInitialQueue_(context, cap);

    context.rows.forEach(function (row, index) {
      if (!before[index] && row['Date envoi']) {
        test.sent.push({
          name: String(row['Nom du SaaS']),
          email: String(row['Email public']),
          state: String(row['État envoi'] || '')
        });
      }
    });

    if (!test.sent.length) {
      test.notes.push(
        'Aucun e-mail envoyé : aucune ligne « À contacter » ajoutée ' +
        'automatiquement avec e-mail vérifié, ou limite quotidienne atteinte.'
      );
    }

    test.seconds = Math.round((Date.now() - started) / 1000);

    saveLastTest_(test);

    logHistory_('Test limité', {
      seconds: test.seconds,
      queued: test.queued.length,
      sent: test.sent.length,
      notes: test.notes.join(' | ')
    });

    writeReportTab_();
  } finally {
    lock.releaseLock();
  }

  notify_(
    'Test terminé en ' + test.seconds + ' s. ' +
    'En file : ' + test.queued.length + '. ' +
    'Envoyés : ' + test.sent.length +
    (test.sent.length
      ? ' (' + test.sent.map(function (item) { return item.name; }).join(', ') + ')'
      : '') +
    '. Le détail est dans l’onglet « Rapport ».' +
    (test.notes.length ? ' Notes : ' + test.notes.join(' | ') : '')
  );
}

function refreshReportTab() {
  writeReportTab_();
  notify_('Onglet Rapport mis à jour.');
}

function fmtDate_(value) {
  const date = toDate_(value);

  return date
    ? Utilities.formatDate(date, CONFIG.TIME_ZONE, 'yyyy-MM-dd HH:mm')
    : String(value || '');
}

function reportCell_(value) {
  if (typeof value === 'string' && /^[=+\-@]/.test(value)) {
    return "'" + value;
  }

  return value === null || value === undefined ? '' : value;
}

function countBy_(rows, header) {
  const counts = {};

  rows.forEach(function (row) {
    const key = String(row[header] || '(vide)').trim() || '(vide)';
    counts[key] = (counts[key] || 0) + 1;
  });

  return Object.keys(counts)
    .sort(function (a, b) { return counts[b] - counts[a]; })
    .map(function (key) { return [key, counts[key]]; });
}

function buildReportRows_() {
  const props = PropertiesService.getScriptProperties();

  function parse(key) {
    try {
      return JSON.parse(props.getProperty(key) || 'null');
    } catch (error) {
      return null;
    }
  }

  const discovery = parse('LAST_DISCOVERY');
  const test = parse('LAST_TEST');
  const context = getContext_();
  const prospects = context.rows.filter(function (row) { return row['Nom du SaaS']; });

  const out = [];
  const titles = [];
  const headers = [];

  function title(text) {
    titles.push(out.length);
    out.push([text]);
  }

  function header(cells) {
    headers.push(out.length);
    out.push(cells);
  }

  out.push(['RAPPORT DE DATA — MACHINE DE PROSPECTION', fmtDate_(new Date())]);
  titles.push(0);
  out.push([]);

  title('1. DERNIER LANCEMENT (machine ou test)');

  if (test) {
    out.push(['Date', fmtDate_(test.date)]);
    out.push(['Durée (secondes)', test.seconds]);
    out.push(['Mis en file (étape 2)', (test.queued || []).length, (test.queued || []).join(', ')]);
    out.push(['E-mails envoyés (étape 3)', (test.sent || []).length,
      (test.sent || []).map(function (item) { return item.name + ' <' + item.email + '>'; }).join(' ; ')]);
    out.push(['Notes', (test.notes || []).join(' | ')]);

    if ((test.phases || []).length) {
      out.push([]);
      header(['Phase', 'Durée (s)', 'Résultat', 'Détail']);

      test.phases.forEach(function (phase) {
        out.push([phase.name, phase.seconds, phase.result, phase.detail]);
      });
    }
  } else {
    out.push(['Aucun test enregistré.']);
  }

  out.push([]);
  title('2. ENTONNOIR DE LA DERNIÈRE DÉCOUVERTE');

  if (discovery) {
    const details = discovery.details || [];
    const added = details.filter(function (item) { return item.result === 'Ajouté'; });
    const rejected = details.filter(function (item) { return item.result === 'Écarté'; });

    const degraded = added.filter(function (item) {
      return item.claimedStatus &&
        item.claimedStatus.toLowerCase() !== 'unverified' &&
        item.finalStatus === 'Non vérifié';
    });

    out.push(['Date', fmtDate_(discovery.date)]);
    out.push(['Segments explorés', (discovery.segments || []).join(' ; ')]);
    out.push(['Candidats proposés par Claude', discovery.proposed || details.length]);
    out.push(['Écartés par le script', rejected.length]);
    out.push(['Ajoutés', added.length]);
    out.push(['dont e-mail vérifié', added.filter(function (item) { return item.emailVerified; }).length]);
    out.push(['dont page de contact accessible', added.filter(function (item) { return item.contactOk; }).length]);
    out.push(['dont statut ElevenLabs dégradé en « Non vérifié »', degraded.length]);
    out.push(['Erreurs', (discovery.errors || []).join(' | ')]);

    const reasons = {};

    rejected.forEach(function (item) {
      reasons[item.reason] = (reasons[item.reason] || 0) + 1;
    });

    out.push(['Raisons d’écart', Object.keys(reasons).map(function (key) {
      return key + ' : ' + reasons[key];
    }).join(' ; ') || 'aucune']);

    out.push([]);
    title('3. DÉTAIL PAR CANDIDAT (dernière découverte)');
    header(['Segment', 'Nom', 'Site', 'Statut annoncé', 'Statut final',
      'E-mail annoncé', 'E-mail vérifié', 'Page contact OK', 'Résultat', 'Raison']);

    details.forEach(function (item) {
      out.push([item.segment, item.name, item.site, item.claimedStatus,
        item.finalStatus, item.claimedEmail,
        item.emailVerified ? 'OUI' : 'NON', item.contactOk ? 'OUI' : 'NON',
        item.result, item.reason]);
    });
  } else {
    out.push(['Aucune découverte enregistrée.']);
  }

  out.push([]);
  title('4. RÉGLAGES ACTIFS');

  ['AUTO_SEND', 'DAILY_LIMIT', 'WEEKDAYS_ONLY', 'SEND_START_HOUR', 'SEND_END_HOUR',
    'MAX_BOUNCES_PAUSE', 'TEST_MAX_SENDS', 'DISCOVERY_PER_CALL', 'DISCOVERY_MAX_CALLS',
    'MODEL', 'BLOCKLIST_DOMAINS'].forEach(function (key) {
    out.push([key, getSetting_(key)]);
  });

  out.push([]);
  title('5. STATISTIQUES DE LA BASE');

  const contacted = prospects.filter(function (row) { return row['Date envoi']; });
  const replies = prospects.filter(function (row) { return row['Dernière réponse']; });

  out.push(['Prospects dans la base', prospects.length]);
  out.push(['Contactés', contacted.length]);
  out.push(['Réponses', replies.length,
    contacted.length ? Math.round(1000 * replies.length / contacted.length) / 10 + ' %' : '']);
  out.push(['Rebonds', prospects.filter(function (row) { return row['État envoi'] === 'Rebond'; }).length]);
  out.push([]);
  header(['Statut prospection', 'Nombre']);
  countBy_(prospects, 'Statut prospection').forEach(function (line) { out.push(line); });
  out.push([]);
  header(['Statut Corentin / ElevenLabs', 'Nombre']);
  countBy_(prospects, 'Corentin').forEach(function (line) { out.push(line); });
  out.push([]);
  header(['État d’envoi', 'Nombre']);
  countBy_(prospects, 'État envoi').forEach(function (line) { out.push(line); });
  out.push([]);
  header(['Type de SaaS', 'Nombre']);
  countBy_(prospects, 'Type de SaaS').forEach(function (line) { out.push(line); });

  out.push([]);
  title('6. BASE COMPLÈTE');

  const columns = ['ID prospect', 'Nom du SaaS', 'Site', 'Email public', 'Statut prospection',
    'Corentin', 'Zone / langue', 'Type de SaaS', 'Date envoi', 'Relance 1 envoyée',
    'Relance 2 envoyée', 'Dernière réponse', 'Résultat commercial', 'État envoi',
    'Erreur envoi', 'Source preuve', 'Notes / prochaine action'];

  header(columns);

  prospects.forEach(function (row) {
    out.push(columns.map(function (column) {
      const value = row[column];

      return /^(Date|Relance|Dernière)/.test(column) ? fmtDate_(value) : value;
    }));
  });

  return { rows: out, titles: titles, headers: headers };
}

function writeReportTab_() {
  const report = buildReportRows_();
  const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);

  let sheet = ss.getSheetByName('Rapport');

  if (!sheet) sheet = ss.insertSheet('Rapport');

  sheet.clear();

  const width = Math.max.apply(null, report.rows.map(function (line) {
    return line.length;
  }).concat([2]));

  const padded = report.rows.map(function (line) {
    const cells = line.map(reportCell_);

    while (cells.length < width) cells.push('');

    return cells;
  });

  if (sheet.getMaxRows() < padded.length) {
    sheet.insertRowsAfter(sheet.getMaxRows(), padded.length - sheet.getMaxRows());
  }

  if (sheet.getMaxColumns() < width) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), width - sheet.getMaxColumns());
  }

  sheet.getRange(1, 1, padded.length, width).setValues(padded);

  report.titles.forEach(function (index) {
    sheet.getRange(index + 1, 1, 1, width)
      .setFontWeight('bold')
      .setBackground('#d9ead3');
  });

  report.headers.forEach(function (index) {
    sheet.getRange(index + 1, 1, 1, width)
      .setFontWeight('bold')
      .setBackground('#eeeeee');
  });

  sheet.setColumnWidth(1, 260);
  sheet.setColumnWidth(2, 220);
  sheet.setFrozenRows(1);
}

// ---------------------------------------------------------------
// TRAITEMENT (ENVOI, RÉPONSES, REBONDS, RELANCES)
// ---------------------------------------------------------------

function processProspectionMachine() {
  runMachine_(false);
}

function processProspectionMachineNow() {
  runMachine_(true);
}

function runMachine_(force) {
  const lock = LockService.getScriptLock();

  // 26/10/2026 : chaque déclenchement laisse une trace (qui l'a lancé, verrou, erreur),
  // pour ne plus jamais avoir un passage « silencieux » comme les 24-26/10.
  let who = '';
  try { who = Session.getActiveUser().getEmail() || Session.getEffectiveUser().getEmail(); } catch (e) { who = '?'; }
  logJournal_('passage', '⏯️ déclenché', 'compte=' + who + (force ? ' (forcé)' : ''));

  if (!lock.tryLock(30000)) {
    logJournal_('passage', '⏭️ verrou occupé : passage sauté', 'un autre passage (réponses IA, opportunités ou watchdog) tenait le verrou');
    return;
  }

  try {
    runMachineBody_(force);
  } catch (error) {
    logJournal_('passage', '⚠️ erreur moteur SaaS', safeError_(error));
    // Avant : une erreur ici (alias Gmail manquant, en-tête supprimé, etc.)
    // disparaissait silencieusement — aucune trace nulle part, et le moteur
    // restait bloqué des heures sans que personne ne le sache. Désormais
    // elle est toujours visible dans l'onglet Historique.
    logHistory_('⚠️ Erreur moteur (passage ignoré)', {
      notes: safeError_(error)
    });
    throw error;
  } finally {
    lock.releaseLock();
  }
}

function runMachineBody_(force) {
  {
    assertSenderAlias_();
    assertRequiredHeaders_();

    const context = getContext_();
    const before = counters_(context);

    detectReplies_(context);
    detectBounces_(context);
    migrateConfirmedPartners_(context);

    if (getBoolSetting_('MASTER_PAUSE')) {
      // Pause globale : ni premier mail, ni relance. Les réponses, rebonds
      // et passages en partenaire actif restent traités ci-dessus (aucun
      // envoi, donc sans danger même en pause).
      return;
    }

    if (force || inSendWindow_()) {
      // Observabilité (26/10/2026) : début et fin de passage visibles dans Journal script.
      let budgetLog = '';
      try {
        budgetLog = 'quota=' + MailApp.getRemainingDailyQuota() + ', budget 1ers mails=' +
          budgetPasse_(getNumberSetting_('MAX_SENDS_PER_RUN', 15), true) +
          ', pause douce=' + cooldownRestantMin_() + ' min';
      } catch (e) { budgetLog = 'lecture quota impossible'; }
      logJournal_('passage', '▶️ début', budgetLog);

      // Ordre (03/11/2026) : les PREMIERS MAILS passent en premier, les relances ensuite.
      // La pause automatique sur rebonds a été retirée (2026-10-11) : la
      // vérification d'adresse MyEmailVerifier avant chaque envoi (voir
      // verifyEmailAddress_) est désormais la protection principale contre
      // les rebonds. Le nombre de rebonds récents reste calculé et affiché
      // dans le rapport quotidien (Historique / Synthèse), seulement pour
      // information — il ne bloque plus les envois.
      processInitialQueue_(context, budgetPasse_(getNumberSetting_('MAX_SENDS_PER_RUN', 15), true));
      logJournal_('passage', '… premiers mails terminés', 'début des relances');

      processFollowUps_(context);
      processIntegrationReminders_(context);
    }

    const after = counters_(context);
    logJournal_('passage', '⏹️ fin', 'premiers mails +' + (after.sent - before.sent) +
      ', relances +' + (after.fu - before.fu));

    if (
      after.sent !== before.sent ||
      after.fu !== before.fu ||
      after.replies !== before.replies
    ) {
      logHistory_('Envoi auto', {
        sent: after.sent - before.sent,
        followUps: after.fu - before.fu,
        replies: after.replies - before.replies,
        bounces: recentBounceCount_(context)
      });
    }
  }
}

function inSendWindow_() {
  const now = new Date();

  if (getBoolSetting_('WEEKDAYS_ONLY')) {
    const weekday = Number(Utilities.formatDate(now, CONFIG.TIME_ZONE, 'u'));
    if (weekday >= 6) return false;
  }

  const hour = Number(Utilities.formatDate(now, CONFIG.TIME_ZONE, 'H'));

  return (
    hour >= getNumberSetting_('SEND_START_HOUR', 9) &&
    hour < getNumberSetting_('SEND_END_HOUR', 17)
  );
}

// ---------------------------------------------------------------
// ANTI-DOUBLON : jamais deux premiers e-mails à la même entreprise
// ---------------------------------------------------------------

const FREE_MAIL_DOMAINS = [
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com',
  'yahoo.com', 'icloud.com', 'proton.me', 'protonmail.com', 'aol.com'
];

function emailDomain_(email) {
  return String(email || '').trim().toLowerCase().split('@')[1] || '';
}

// Renvoie la raison si cette boîte ou cette entreprise a déjà été contactée, sinon ''.
function duplicateReason_(context, index, email) {
  const row = context.rows[index];
  const address = String(email || '').trim().toLowerCase();
  const domain = emailDomain_(address);
  const isFree = FREE_MAIL_DOMAINS.indexOf(domain) !== -1;
  const siteHost = hostOf_(row['Site']);
  const name = normalizeName_(row['Nom du SaaS']);

  for (let i = 0; i < context.rows.length; i++) {
    if (i === index) continue;

    const other = context.rows[i];

    if (!other['Nom du SaaS'] || !other['Date envoi']) continue;

    const otherEmail = String(other['Email public'] || '').trim().toLowerCase();
    const label = String(other['Nom du SaaS']);

    if (otherEmail && otherEmail === address) return 'même adresse que ' + label;
    if (!isFree && domain && emailDomain_(otherEmail) === domain) {
      return 'même domaine e-mail que ' + label;
    }
    if (siteHost && hostOf_(other['Site']) === siteHost) return 'même site que ' + label;
    if (name && normalizeName_(label) === name) return 'même nom que ' + label;
  }

  // Envois faits hors du Sheet : on regarde aussi les messages envoyés dans Gmail.
  try {
    const query = 'in:sent (to:' + address + (isFree || !domain ? '' : ' OR to:' + domain) + ')';

    if (GmailApp.search(query, 0, 1).length) {
      return 'déjà un e-mail envoyé à cette adresse ou ce domaine (Gmail)';
    }
  } catch (error) {
    console.log('Contrôle Gmail impossible : ' + safeError_(error));
  }

  return '';
}

// Espacement RÉEL des envois, TOUS passages et TOUS moteurs confondus (1ers
// mails + relances + relances d'intégration, moteur SaaS ET Opportunités).
// Utilities.sleep() après l'envoi n'espaçait que les envois À L'INTÉRIEUR
// d'une même boucle : si le watchdog force un passage de rattrapage juste
// après le passage normal (ou si un passage Opportunités tombe près d'un
// passage SaaS), un envoi du premier passage et un envoi du second pouvaient
// tomber à quelques secondes d'écart malgré SEND_DELAY_MS — repéré le 16/10
// (rapport quotidien : erreurs "Trop d'appels..." + rafale à 0 s entre deux
// relances). Cette fonction retient l'heure du DERNIER envoi réel dans les
// propriétés du script (donc partagée par tous les passages et moteurs) et
// attend, avant d'envoyer, ce qu'il reste de SEND_DELAY_MS depuis ce dernier
// envoi.
function waitForSendSlot_() {
  const props = PropertiesService.getScriptProperties();
  const delayMs = getNumberSetting_('SEND_DELAY_MS', 18000);
  const lastAt = Number(props.getProperty('LAST_SEND_AT_MS') || 0);
  const elapsed = Date.now() - lastAt;

  if (lastAt && elapsed < delayMs) {
    Utilities.sleep(delayMs - elapsed);
  }

  props.setProperty('LAST_SEND_AT_MS', String(Date.now()));
}

// 10/11/2026 : les adresses « hello@ » rebondissent deux fois plus que les autres
// (23 % contre 11 % en moyenne) : elles passent en dernier dans la file.
// 18/11/2026 (décision d'Etienne : le moteur s'optimise seul d'après les données) :
// taux de réponse par type de SaaS. Réponse positive = classification A, B, C, D,
// E, F, G ou I, ou partenaire. Score lissé (évite de se fier à 2 envois) :
// (positives + 1) / (envois + 10). Sert à ordonner la file des premiers mails.
function statistiquesSegments_(context) {
  const seg = {};
  context.rows.forEach(function (row) {
    const type = String(row['Type de SaaS'] || '').trim();
    if (!type) return;
    const s = seg[type] || (seg[type] = { envoyes: 0, reponses: 0, positives: 0 });
    if (row['Date envoi']) s.envoyes++;
    const etat = String(row['Statut prospection'] || '') + ' ' + String(row['État envoi'] || '');
    const classe = String(row['Classification réponse IA'] || '').trim().toUpperCase().charAt(0);
    const partenaire = /partenaire|voix intégrée/i.test(etat) || row['Voix ajoutée (confirmée)'] === true;
    const repondu = /Réponse/.test(etat) || partenaire;
    if (repondu) s.reponses++;
    if (partenaire || 'ABCDEFGI'.indexOf(classe) !== -1 && classe) s.positives++;
  });
  Object.keys(seg).forEach(function (k) {
    const s = seg[k];
    s.score = (s.positives + 1) / (s.envoyes + 10);
    s.tauxReponse = s.envoyes ? s.reponses / s.envoyes : 0;
    s.tauxPositif = s.envoyes ? s.positives / s.envoyes : 0;
  });
  return seg;
}

// Onglet « Taux par segment » (lecture seule, remis à jour chaque heure).
function ecrireTauxSegments_(context) {
  const seg = statistiquesSegments_(context);
  const lignes = Object.keys(seg).map(function (k) {
    const s = seg[k];
    return [k, s.envoyes, s.reponses, s.positives,
      Math.round(s.tauxReponse * 1000) / 10 + ' %',
      Math.round(s.tauxPositif * 1000) / 10 + ' %',
      Math.round(s.score * 1000) / 1000];
  }).filter(function (l) { return l[1] > 0; })
    .sort(function (a, b) { return b[6] - a[6]; });
  const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  let sheet = ss.getSheetByName('Taux par segment');
  if (!sheet) sheet = ss.insertSheet('Taux par segment');
  sheet.clearContents();
  const entete = ['Type de SaaS', 'Mails 1 envoyés', 'Réponses', 'Réponses positives',
    'Taux de réponse', 'Taux positif', 'Score de priorité (file d’envoi)'];
  sheet.getRange(1, 1, 1, entete.length).setValues([entete]).setFontWeight('bold');
  if (lignes.length) sheet.getRange(2, 1, lignes.length, entete.length).setValues(lignes);
  sheet.setFrozenRows(1);
  return lignes;
}

function ordreEnvoiPremiersMails_(context) {
  const seg = statistiquesSegments_(context);
  const catchAll = JSON.parse(PropertiesService.getScriptProperties().getProperty('CATCHALL_IDS') || '{}');
  const sains = [];
  const risques = [];

  context.rows.forEach(function (row, i) {
    const local = String(row['Email public'] || '').split('@')[0].trim().toLowerCase();
    const incertain = local === 'hello' || catchAll[String(row['ID prospect'] || '')];
    (incertain ? risques : sains).push(i);
  });

  // Les segments qui répondent le plus passent en premier (à score égal, l'ordre
  // de la feuille est conservé).
  const scoreDe = function (i) {
    const s = seg[String(context.rows[i]['Type de SaaS'] || '').trim()];
    return s ? s.score : 1 / 10;
  };
  sains.sort(function (a, b) { return (scoreDe(b) - scoreDe(a)) || (a - b); });

  return sains.concat(risques);
}

function processInitialQueue_(context, cap) {
  let remaining = Math.max(
    0,
    getNumberSetting_('DAILY_LIMIT', CONFIG.DAILY_LIMIT) -
      countInitialSendsToday_(context)
  );

  if (cap !== undefined) remaining = Math.min(remaining, cap);

  if (!remaining) return;

  const ordreFile = ordreEnvoiPremiersMails_(context);

  for (
    let rang = 0;
    rang < ordreFile.length && remaining > 0;
    rang++
  ) {
    const i = ordreFile[rang];
    const row = context.rows[i];

    if (
      row['Envoyer'] !== true ||
      row['Date envoi']
    ) {
      continue;
    }

    const sheetRow = CONFIG.FIRST_DATA_ROW + i;

    if (isPresentBanned_(row)) {
      writeFields_(context, sheetRow, {
        'Envoyer': false,
        'À relancer': false,
        'Statut prospection': 'Banni — voix déjà présente',
        'État envoi': 'Banni — voix déjà présente chez ce SaaS, aucun contact autorisé',
        'Erreur envoi': ''
      });

      continue;
    }

    // Dernier filet de sécurité, juste avant l'envoi : revisite le site du
    // prospect (et ses pages de preuve connues) et cherche l'ID ElevenLabs
    // exact de Corentin. Protège contre le cas où la plateforme a ajouté la
    // voix APRÈS sa découverte (par ChatGPT ou autrement), ou si la colonne
    // "Corentin" n'a pas été correctement renseignée à la découverte. Fail
    // open : si le site ne répond pas, on n'empêche pas l'envoi pour autant.
    const recheck = recheckVoicePresence_(row);

    if (recheck.present) {
      writeFields_(context, sheetRow, {
        'Envoyer': false,
        'À relancer': false,
        'Corentin': 'Exact confirmé',
        'Source preuve': recheck.url,
        'Statut prospection': 'Banni — voix déjà présente (détectée au recontrôle)',
        'État envoi': 'Banni — voix retrouvée sur leur site juste avant l’envoi',
        'Erreur envoi': ''
      });

      continue;
    }

    const recipient = String(
      row['Email public'] || ''
    ).trim();

    // Toujours régénéré à partir des modèles actuels de Réglages juste avant
    // l'envoi — jamais réutilisé depuis un texte mis en cache plus tôt. Ça
    // évite qu'un e-mail 1 modifié il y a des semaines dans Réglages reste
    // bloqué sur l'ancien texte pour les lignes déjà en file (incident du
    // 11/10 : plusieurs mails "Clipate"/etc. partis avec un ancien modèle
    // alors que Réglages avait déjà été mis à jour).
    const rawDraft = buildInitialDraft_(row);

    writeFields_(context, sheetRow, {
      'Message de contact': rawDraft
    });

    const draft = parseDraft_(rawDraft);

    if (!isValidEmail_(recipient)) {
      writeFields_(context, sheetRow, {
        'Envoyer': false,
        'État envoi': 'Formulaire manuel',
        'Erreur envoi': 'Aucune adresse email exploitable'
      });

      continue;
    }

    if (getBoolSetting_('EMAIL_VERIFY_ENABLED')) {
      const verif = verifyEmailAddress_(recipient);

      // 10/11/2026 : on journalise la vraie réponse du vérificateur pour chaque
      // premier mail, afin de voir ce qu'il renvoie réellement (le filtre n'a
      // jamais rejeté aucune adresse sur 653 envois).
      logJournal_('vérif e-mail',
        verif.checked ? (verif.safe ? '✅ ok' : '⛔ invalide') : 'ℹ️ non vérifié',
        recipient + ' — ' + String(verif.raw || '').slice(0, 120));

      // 10/11/2026 (décision d'Etienne) : une adresse « hello@ » (23 % de rebonds)
      // ne part que si le vérificateur répond explicitement « valide ». Sinon elle
      // est mise de côté (statut dédié, pas supprimée) : elle sort de la file et
      // ne sera pas revérifiée à chaque passage.
      if (
        !(verif.checked && !verif.safe) &&
        String(recipient).split('@')[0].trim().toLowerCase() === 'hello' &&
        !(verif.checked && verif.valid)
      ) {
        writeFields_(context, sheetRow, {
          'Envoyer': false,
          'Statut prospection': 'Mis de côté — hello@ non confirmé',
          'État envoi': 'Mis de côté — adresse hello@ non confirmée « valide » par le vérificateur',
          'Erreur envoi': ''
        });

        continue;
      }

      // 18/11/2026 : adresse « catch-all » (le serveur accepte tout, donc risque de
      // rebond ou de boîte non lue) : elle passe en fin de file au lieu d'être
      // envoyée tout de suite ; elle part quand les adresses sûres sont épuisées.
      if (verif.checked && verif.safe && /catch/i.test(String(verif.raw || ''))) {
        const ids = JSON.parse(PropertiesService.getScriptProperties().getProperty('CATCHALL_IDS') || '{}');
        const cle = String(row['ID prospect'] || '');
        if (cle && !ids[cle]) {
          ids[cle] = 1;
          PropertiesService.getScriptProperties().setProperty('CATCHALL_IDS', JSON.stringify(ids));
          logJournal_('vérif e-mail', 'ℹ️ catch-all reporté en fin de file', recipient);
          continue;
        }
      }

      // 19/11/2026 (décision d'Etienne, option 2) : une adresse que le vérificateur ne
      // peut pas confirmer (« Unknown », « greylistée ») n'est plus envoyée : les
      // rebonds viennent de là (6 % sur 3 jours, seuil 5 %). Une adresse greylistée
      // (refus temporaire) est réessayée aux 3 passages suivants avant d'être mise de
      // côté (statut dédié, rien n'est supprimé). Réglage EMAIL_STRICT = TRUE : on
      // exclut aussi les catch-all (seules les adresses « valides » partent).
      if (verif.checked && verif.safe && !verif.valid) {
        const brut = String(verif.raw || '');
        const estCatchAll = /catch/i.test(brut);
        const exclure = !estCatchAll || getBoolSetting_('EMAIL_STRICT');

        if (exclure) {
          const cleEssai = String(row['ID prospect'] || '');
          const essaiProps = PropertiesService.getScriptProperties();
          const essais = JSON.parse(essaiProps.getProperty('GREYLIST_TRIES') || '{}');
          const temporaire = /grey/i.test(brut);

          if (temporaire && cleEssai && (essais[cleEssai] || 0) < 3) {
            essais[cleEssai] = (essais[cleEssai] || 0) + 1;
            essaiProps.setProperty('GREYLIST_TRIES', JSON.stringify(essais));
            logJournal_('vérif e-mail', 'ℹ️ greylistée : réessai au prochain passage', recipient + ' (essai ' + essais[cleEssai] + '/3)');
            continue;
          }

          writeFields_(context, sheetRow, {
            'Envoyer': false,
            'Statut prospection': 'Mis de côté — adresse non confirmée',
            'État envoi': 'Mis de côté — adresse non confirmée « valide » par le vérificateur (' + brut.slice(0, 60) + ')',
            'Erreur envoi': ''
          });
          logJournal_('vérif e-mail', 'ℹ️ mise de côté (non confirmée)', recipient + ' — ' + brut.slice(0, 80));

          continue;
        }
      }

      if (verif.checked && !verif.safe) {
        writeFields_(context, sheetRow, {
          'Envoyer': false,
          'À relancer': false,
          'Statut prospection': 'Email invalide (vérifié)',
          'État envoi': 'Email invalide — vérification API avant envoi',
          'Erreur envoi': 'MyEmailVerifier : ' + verif.raw
        });

        continue;
      }
    }

    if (!draft.subject || !draft.body) {
      writeFields_(context, sheetRow, {
        'Envoyer': false,
        'État envoi': 'Bloqué',
        'Erreur envoi': 'Objet ou message manquant'
      });

      continue;
    }

    const duplicate = duplicateReason_(context, i, recipient);

    if (duplicate) {
      // Filet de sécurité (20/10/2026) : context.rows[i] est un instantané pris
      // au début du passage. Si une exécution qui se chevauche (watchdog de
      // rattrapage, passage horaire voisin) a, entre-temps, réellement envoyé
      // ce mail et écrit "Date envoi" dans la feuille, l'instantané en mémoire
      // ne le sait pas encore et ce bloc rebasculerait à tort la ligne en
      // "Doublon — non envoyé" (avec À relancer forcé à false), supprimant sa
      // relance planifiée malgré un envoi réel. On relit donc la VRAIE valeur
      // de "Date envoi" dans la feuille juste avant d'écrire : si un envoi a
      // eu lieu dans l'intervalle, on n'y touche plus.
      const dateEnvoiReelle = context.sheet
        .getRange(sheetRow, context.map['Date envoi'])
        .getValue();

      if (dateEnvoiReelle) {
        continue;
      }

      writeFields_(context, sheetRow, {
        'Envoyer': false,
        'À relancer': false,
        'Statut prospection': 'Doublon',
        'État envoi': 'Doublon — non envoyé',
        'Erreur envoi': 'Déjà contacté : ' + duplicate
      });

      continue;
    }

    let sent = false;

    try {
      const options = initialMailOptions_(draft.body);

      writeFields_(context, sheetRow, {
        'Envoyer': false
      });

      SpreadsheetApp.flush();

      // Espacement RÉEL entre deux envois, tous passages et tous moteurs
      // confondus (voir waitForSendSlot_). Posé AVANT l'envoi (et non plus
      // après) pour que ça reste vrai même si le watchdog force un passage
      // de rattrapage juste après celui-ci.
      const refusPremier = controleAvantEnvoi_(recipient, 'Premier mail', true);
      if (refusPremier) throw new Error(refusPremier);

      waitForSendSlot_();

      // Version texte brut (secours) : sans les repères de soulignement __ __.
      GmailApp.sendEmail(
        recipient,
        draft.subject,
        String(draft.body).replace(/__/g, ''),
        options
      );

      sent = true;
      journaliserEnvoi_('Premier mail', row['Nom du SaaS'], recipient, '');

      const now = new Date();

      writeFields_(context, sheetRow, {
        'Date envoi': now
      });

      // Garde une copie du dernier mail 1 réellement envoyé (objet + début du
      // corps en clair), relue par le rapport quotidien pour vérifier que le
      // bon modèle part bien — ça aurait permis de détecter immédiatement le
      // bug de cache qui envoyait l'ancien corps de mail.
      saveLastSentSample_(draft.subject, draft.body);

      const thread = findSentThread_(
        recipient,
        draft.subject
      );

      writeFields_(context, sheetRow, {
        'Envoyer': false,
        'À relancer': true,
        'Statut prospection': 'Contacté',
        'Canal utilisé': 'Email',
        'Date du premier contact': now,
        'Prochaine relance': addDays_(
          now,
          CONFIG.FOLLOW_UP_1_DAYS
        ),
        'État envoi': 'Envoyé',
        'Date envoi': now,
        'ID conversation': thread ? thread.getId() : '',
        'Erreur envoi': ''
      });

      remaining--;
    } catch (error) {
      logJournal_('premier mail', '❌ ' + String(row['Nom du SaaS'] || ''), safeError_(error));
      if (!sent && isSoftRefusal_(error)) {
        // Refus doux (pause, quota, rafale) : la ligne reste en file, on arrête ce passage.
        writeFields_(context, sheetRow, { 'Envoyer': true });
        break;
      }
      if (!sent && isGmailQuotaError_(error)) {
        // envoiReel=true : cette erreur vient d'un essai d'ENVOI réel
        // (GmailApp.sendEmail juste au-dessus), jamais d'une simple lecture —
        // voir le commentaire du 30/10/2026 sur gererErreurQuotaGmail_.
        gererErreurQuotaGmail_(error, true);
        writeFields_(context, sheetRow, { 'Envoyer': true });
        break;
      }
      if (!sent && isDailyCapReached_(error)) {
        // Plafond quotidien global déjà atteint (voir isDailyCapReached_) : ce
        // prospect n'a rien de défectueux, on le laisse en file pour un
        // prochain passage et on arrête ce passage-ci.
        writeFields_(context, sheetRow, { 'Envoyer': true });
        break;
      }
      writeFields_(context, sheetRow, {
        'Envoyer': false,
        'À relancer': false,
        'État envoi': sent
          ? 'Envoyé — suivi à vérifier'
          : 'Erreur — vérifier Gmail avant nouvel essai',
        'Erreur envoi': safeError_(error)
      });
    }
  }
}

// 27/10/2026 (correctif autonome) : cette boucle appelait GmailApp.getThreadById
// (+ lecture des messages via hasExternalReply_) pour QUASIMENT CHAQUE ligne de
// Prospection ayant un ID conversation (plusieurs centaines aujourd'hui), à
// CHAQUE passage horaire, et c'est la toute première chose que fait
// runMachineBody_ (avant même le log "▶️ début" et les premiers mails/relances).
// Même cause que le correctif déjà déployé sur processReplyAgentQueue_
// (commit 451ab86, 26/10) : sans limite de temps, le passage pouvait prendre
// plusieurs minutes avant d'atteindre l'envoi, ce qui explique l'absence totale
// de logs "▶️ début"/"⏹️ fin" et 0 premier mail envoyé toute la matinée du
// 27/10 malgré une fenêtre d'envoi ouverte et un quota Gmail sain (99/100).
// Même borne de temps + reprise par rotation, sans toucher à la logique de
// détection elle-même.
function detectReplies_(context) {
  const DETECT_REPLIES_TIME_BUDGET_MS = 90 * 1000;
  const startedAt = Date.now();
  const totalRows = context.rows.length;
  const rotationProps = PropertiesService.getScriptProperties();
  let rotationStart = Number(rotationProps.getProperty('DETECT_REPLIES_ROTATION_INDEX') || 0);
  if (!isFinite(rotationStart) || rotationStart < 0 || rotationStart >= totalRows) rotationStart = 0;

  let checked = 0;
  let stoppedEarly = false;
  let i = rotationStart;

  // 08/11/2026 : pré-tri Gmail en UNE recherche (fils contenant un message
  // extérieur des 60 derniers jours) au lieu de lire ~1000 fils un par un.
  // Cause du blocage depuis le 29/10 : la lecture ligne à ligne atteignait le
  // quota Gmail de lecture avant la fin du tour, si bien qu'aucune réponse
  // n'était plus détectée. Seuls les fils trouvés sont relus.
  let bloque = false;
  let candidats = null;
  try {
    candidats = {};
    GmailApp.search('-from:' + CONFIG.SENDER_ALIAS + ' newer_than:60d', 0, 500)
      .forEach(function (thread) { candidats[thread.getId()] = true; });
  } catch (error) {
    candidats = null;
    if (isGmailQuotaError_(error)) {
      gererErreurQuotaGmail_(error);
      bloque = true;
    }
  }
  if (bloque) {
    PropertiesService.getScriptProperties().setProperty('DETECT_REPLIES_BLOQUEE_AT', String(Date.now()));
    return;
  }

  for (let seen = 0; seen < totalRows; seen++, i = (i + 1) % totalRows) {
    if (Date.now() - startedAt > DETECT_REPLIES_TIME_BUDGET_MS) {
      stoppedEarly = true;
      break;
    }

    checked++;
    const row = context.rows[i];

    // 08/11/2026 : seules les conversations trouvées par la recherche groupée sont relues.
    if (candidats && !candidats[String(row['ID conversation'])]) continue;

    if (
      !row['ID conversation'] ||
      row['Dernière réponse']
    ) {
      continue;
    }

    const thread = getThreadSafely_(
      row['ID conversation']
    );

    if (!thread) continue;

    // 27/10/2026 : thread.getMessages() (appelé par hasExternalReply_, et au
    // premier appel GmailApp.getAliases() via getOwnAddresses_) peut échouer
    // même quand getThreadById a réussi (quota Gmail atteint ENTRE les deux
    // appels, surtout en fin de journée avec ~1000 lignes revérifiées). Avant
    // ce correctif, l'erreur n'était interceptée nulle part ici et remontait
    // jusqu'à runMachine_, qui annulait alors TOUT le passage — y compris
    // l'envoi des premiers mails/relances plus bas dans runMachineBody_, même
    // quand leur propre quota d'envoi (MailApp) était intact. Repéré le
    // 27/10/2026, passage 16h01 : "erreur moteur SaaS — Trop d'appels... :
    // gmail." journalisé AVANT même le log "▶️ début" (donc 0 envoi ce
    // passage sans aucune cause réelle côté envoi). Même traitement que
    // processFollowUps_ pour la même erreur : pause douce via
    // gererErreurQuotaGmail_ et arrêt propre de CETTE détection, jamais une
    // exception qui remonte plus haut.
    let hasReply;
    try {
      hasReply = hasExternalReply_(thread);
    } catch (error) {
      logJournal_('réponses', '❌ détection réponse', safeError_(error));
      if (isGmailQuotaError_(error)) {
        gererErreurQuotaGmail_(error);
        bloque = true;
        break;
      }
      continue;
    }

    if (!hasReply) continue;

    writeFields_(
      context,
      CONFIG.FIRST_DATA_ROW + i,
      {
        'À relancer': false,
        'Statut prospection': 'Réponse reçue',
        'Dernière réponse': new Date(),
        'Résultat commercial': 'En discussion',
        'État envoi': 'Réponse reçue',
        'Prochaine relance': ''
      }
    );
  }

  // Reprise (rotation) : le prochain passage repart de la ligne suivante,
  // jamais depuis le début, pour que toutes les lignes soient vues au fil
  // des passages même quand le budget de temps est atteint avant la fin.
  rotationProps.setProperty('DETECT_REPLIES_ROTATION_INDEX', String(i));

  // Bilan santé : date du dernier passage complet sans blocage Gmail.
  if (bloque) {
    PropertiesService.getScriptProperties().setProperty('DETECT_REPLIES_BLOQUEE_AT', String(Date.now()));
  } else if (!stoppedEarly) {
    PropertiesService.getScriptProperties().setProperty('DETECT_REPLIES_LAST_OK_AT', String(Date.now()));
  }

  if (stoppedEarly) {
    logJournal_('réponses', 'ℹ️ détection réponses : budget de temps atteint',
      checked + ' ligne(s) vérifiée(s) sur ' + totalRows + ', reprise au prochain passage');
  }
}

// Repère les e-mails renvoyés par mailer-daemon et stoppe les relances.
// 10/11/2026 : un rebond « passager » (problème temporaire chez le destinataire,
// boîte pleine, nouvel essai automatique de Gmail) n'est PAS une adresse perdue :
// on le journalise et on réessaie, sans abandonner le SaaS ni gonfler le taux.
// Un rebond définitif (adresse introuvable, utilisateur inconnu, domaine absent,
// rejet) reste traité comme avant. En cas de doute, on garde le comportement
// d'avant (rebond définitif).
function estRebondPassager_(body) {
  const dur = /adresse introuvable|address not found|wasn.t found|couldn.t be found|n.existe pas|does not exist|doesn.t exist|user unknown|unknown user|no such user|domain.{0,40}not found|domaine.{0,40}introuvable|\b5\.[1-5]\.\d|rejected|rejet/i;
  const passager = /probl[eè]me temporaire|temporary problem|temporarily|try again later|r[eé]essayer|continuera d.essayer|will keep trying|delivery incomplete|distribution incompl[eè]te|mailbox full|bo[iî]te.{0,30}pleine|quota exceeded|\b4\.[2-7]\.\d/i;
  const texte = String(body || '');
  if (dur.test(texte)) return false;
  return passager.test(texte);
}

function detectBounces_(context) {
  let threads = [];

  try {
    threads = GmailApp.search(
      'from:(mailer-daemon OR postmaster) newer_than:3d',
      0,
      30
    );
  } catch (error) {
    console.log('Recherche de rebonds impossible : ' + safeError_(error));
    return;
  }

  if (!threads.length) return;

  const bodies = [];

  threads.forEach(function (thread) {
    thread.getMessages().forEach(function (message) {
      bodies.push(String(message.getPlainBody() || '').toLowerCase());
    });
  });

  context.rows.forEach(function (row, index) {
    const email = String(row['Email public'] || '').trim().toLowerCase();

    if (
      !row['Date envoi'] ||
      !isValidEmail_(email) ||
      row['État envoi'] === 'Rebond' ||
      row['Dernière réponse']
    ) {
      return;
    }

    const concernes = bodies.filter(function (body) {
      return body.indexOf(email) !== -1;
    });

    if (!concernes.length) return;

    // Tous les messages d'échec pour cette adresse sont passagers : on ne
    // marque PAS « Rebond » (journal une seule fois par adresse et par jour).
    if (concernes.every(estRebondPassager_)) {
      try {
        const props = PropertiesService.getScriptProperties();
        const vus = JSON.parse(props.getProperty('SOFT_BOUNCE_VUS') || '{}');
        const jour = Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'yyyy-MM-dd');

        if (vus[email] !== jour) {
          vus[email] = jour;
          const cles = Object.keys(vus);
          if (cles.length > 300) delete vus[cles[0]];
          props.setProperty('SOFT_BOUNCE_VUS', JSON.stringify(vus));
          logJournal_('rebond passager', 'ℹ️ réessai plus tard', email + ' (problème temporaire, adresse conservée)');
        }
      } catch (e) { /* journalisation facultative */ }
      return;
    }

    writeFields_(context, CONFIG.FIRST_DATA_ROW + index, {
      'À relancer': false,
      'Statut prospection': 'Rebond',
      'État envoi': 'Rebond',
      'Prochaine relance': '',
      'Erreur envoi': 'Rebond détecté le ' +
        Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'yyyy-MM-dd')
    });
  });
}

function recentBounceCount_(context) {
  const limit = Date.now() - 3 * 86400000;

  return context.rows.filter(function (row) {
    const sentAt = toDate_(row['Date envoi']);

    return (
      row['État envoi'] === 'Rebond' &&
      sentAt &&
      sentAt.getTime() >= limit
    );
  }).length;
}

// 08/11/2026 : nombre de relances classiques déjà envoyées AUJOURD'HUI (heure de Paris).
function relancesAujourdhui_(context) {
  const jour = Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'yyyy-MM-dd');
  let n = 0;
  context.rows.forEach(function (row) {
    ['Relance 1 envoyée', 'Relance 2 envoyée'].forEach(function (champ) {
      const v = row[champ];
      if (v && Object.prototype.toString.call(v) === '[object Date]' &&
          Utilities.formatDate(v, CONFIG.TIME_ZONE, 'yyyy-MM-dd') === jour) n++;
    });
  });
  return n;
}

function processFollowUps_(context) {
  const now = new Date();

  // Plafond + délai entre chaque relance, comme pour les premiers mails
  // (processInitialQueue_). Sans ça, si plusieurs dizaines de lignes
  // franchissent leur seuil J+4/J+9 le même jour (un gros lot envoyé le même
  // jour quelques jours plus tôt), TOUTES partent d'un coup, dans la même
  // minute, sans aucune pause — repéré le 12/10 : ~30 relances parties en
  // rafale entre 08:39 et 08:40. MAX_FOLLOWUPS_PER_RUN limite le nombre de
  // relances envoyées par passage, et SEND_DELAY_MS espace chaque envoi.
  let remaining = getNumberSetting_('MAX_FOLLOWUPS_PER_RUN', 10);
  // Plafond journalier (08/11/2026) : priorité aux nouveaux contacts.
  remaining = Math.min(remaining, getNumberSetting_('MAX_FOLLOWUPS_PER_DAY', 10) - relancesAujourdhui_(context));

  for (let i = 0; i < context.rows.length && remaining > 0; i++) {
    const row = context.rows[i];

    if (
      row['À relancer'] !== true ||
      !row['Date envoi'] ||
      row['Dernière réponse']
    ) {
      continue;
    }

    const sheetRow = CONFIG.FIRST_DATA_ROW + i;

    if (isPresentBanned_(row)) {
      writeFields_(context, sheetRow, {
        'À relancer': false,
        'Statut prospection': 'Banni — voix déjà présente',
        'État envoi': 'Banni — voix déjà présente chez ce SaaS, relance interdite',
        'Prochaine relance': '',
        'Erreur envoi': ''
      });

      continue;
    }

    const recipient = String(
      row['Email public'] || ''
    ).trim();

    const sentAt = new Date(row['Date envoi']);
    const age = daysBetween_(sentAt, now);

    // 26/10/2026 : on ne touche à Gmail et on n'attend 18 s QUE pour une relance
    // réellement due. Avant, les lignes sans fil Gmail retrouvable attendaient 18 s
    // chacune puis échouaient, ce qui bloquait tout le passage (limite 6 min)
    // avant les premiers mails.
    const due2 = getBoolSetting_('FOLLOWUP_2_ENABLED') &&
      age >= CONFIG.FOLLOW_UP_2_DAYS && !row['Relance 2 envoyée'];
    const due1 = age >= CONFIG.FOLLOW_UP_1_DAYS && !row['Relance 1 envoyée'];
    if (!due2 && !due1) continue;

    let thread = getThreadSafely_(
      row['ID conversation']
    );

    if (!thread && isValidEmail_(recipient)) {
      // Fil non enregistré : on le retrouve dans les envoyés (une seule recherche).
      try {
        const found = GmailApp.search('in:sent to:' + recipient + ' newer_than:90d', 0, 1);
        if (found.length) {
          thread = found[0];
          writeFields_(context, sheetRow, { 'ID conversation': thread.getId() });
        }
      } catch (searchError) {
        if (isGmailQuotaError_(searchError)) {
          gererErreurQuotaGmail_(searchError);
          break;
        }
      }
    }

    if (!thread) {
      // Introuvable : on n'envoie rien (règle de sécurité) et on ne réessaie plus.
      writeFields_(context, sheetRow, {
        'À relancer': false,
        'État envoi': 'Relance impossible — fil Gmail introuvable',
        'Erreur envoi': 'Conversation introuvable : relance bloquée (à traiter à la main si besoin).'
      });
      continue;
    }

    try {
      if (
        getBoolSetting_('FOLLOWUP_2_ENABLED') &&
        age >= CONFIG.FOLLOW_UP_2_DAYS &&
        !row['Relance 2 envoyée']
      ) {
        waitForSendSlot_();

        sendFollowUp_(
          thread,
          recipient,
          followUp2_(row)
        );

        // Horodatage pris JUSTE APRÈS l'envoi réel (et non plus la variable
        // `now` figée en haut de la fonction) : sinon deux relances envoyées
        // dans le même passage, bien espacées en réalité par SEND_DELAY_MS,
        // se retrouvaient avec exactement le même horodatage dans la feuille
        // — ce qui faisait croire au diagnostic de rafale à un envoi à 0 s
        // d'écart alors que l'envoi Gmail lui-même était correctement espacé.
        writeFields_(context, sheetRow, {
          'À relancer': false,
          'Statut prospection': 'Relance 2',
          'Relance 2 envoyée': new Date(),
          'Prochaine relance': '',
          'État envoi': 'Cycle terminé — attente de réponse',
          'Erreur envoi': ''
        });

        remaining--;
      } else if (
        age >= CONFIG.FOLLOW_UP_1_DAYS &&
        !row['Relance 1 envoyée']
      ) {
        waitForSendSlot_();

        sendFollowUp_(
          thread,
          recipient,
          followUp1_(row)
        );

        const followUp2On = getBoolSetting_('FOLLOWUP_2_ENABLED');

        writeFields_(context, sheetRow, {
          'À relancer': followUp2On,
          'Statut prospection': 'Relance 1',
          'Relance 1 envoyée': new Date(),
          'Prochaine relance': followUp2On ? addDays_(sentAt, CONFIG.FOLLOW_UP_2_DAYS) : '',
          'État envoi': followUp2On
            ? 'Relance 1 envoyée'
            : 'Cycle terminé — attente de réponse',
          'Erreur envoi': ''
        });

        remaining--;
      }
    } catch (error) {
      logJournal_('relance', '❌ ' + String(row['Nom du SaaS'] || ''), safeError_(error));
      if (isSoftRefusal_(error)) break;
      if (isGmailQuotaError_(error)) {
        // envoiReel=true : erreur venant de sendFollowUp_ (thread.replyAll),
        // un vrai essai d'ENVOI — voir le commentaire du 30/10/2026 sur
        // gererErreurQuotaGmail_.
        gererErreurQuotaGmail_(error, true);
        break;
      }
      if (isDailyCapReached_(error)) {
        // Plafond quotidien global déjà atteint (voir isDailyCapReached_) :
        // "À relancer" reste true (pas touché ici), on arrête juste ce passage
        // au lieu de vider le budget d'exécution sur toute la file restante.
        break;
      }
      writeFields_(context, sheetRow, {
        'État envoi': 'Erreur relance',
        'Erreur envoi': safeError_(error)
      });
    }
  }
}

// Répond réellement DANS le même fil Gmail (mêmes en-têtes In-Reply-To /
// References), au lieu d'envoyer un nouvel e-mail isolé avec juste « Re: »
// devant l'objet : le prospect voit la relance dans la conversation du
// premier message, pas comme un mail qui arrive « à froid ».
function sendFollowUp_(thread, recipient, body) {
  if (!isValidEmail_(recipient)) {
    throw new Error('Adresse de relance invalide.');
  }

  const refusRelance = controleAvantEnvoi_(recipient, 'Relance', true);
  if (refusRelance) throw new Error(refusRelance);

  if (!thread) {
    throw new Error(
      'Conversation introuvable : relance bloquée ' +
      'pour éviter de relancer après une réponse non détectée.'
    );
  }

  if (hasExternalReply_(thread)) {
    throw new Error(
      'Réponse détectée : aucun mail de relance envoyé.'
    );
  }

  const messages = thread.getMessages();
  const lastMessage = messages[messages.length - 1];
  const options = mailOptions_();

  // Le texte de la relance reste simple (pas de gras, pas de bannière) pour
  // ne pas ressembler à un envoi automatisé dans une conversation déjà
  // entamée — seule la signature est identique au mail 1 (même design,
  // option 3). bodyWithoutSig = le texte sans la signature texte brut
  // ajoutée par followUp1_/followUp2_, pour ne pas la dupliquer dans le HTML.
  const bodyWithoutSig = body.split('\n\n' + buildSignaturePlainText_())[0];
  const emoji1 = getBoolSetting_('FORMAT_ENABLED') ? getSetting_('FORMAT_EMOJI_1').trim() : '';

  options.htmlBody = asciiSafeHtml_(
    '<div style="background:#ffffff;font-family:Arial,Helvetica,sans-serif;' +
    'font-size:14px;line-height:1.5;color:#202124;margin:0;">' +
    plainBodyToHtml_(bodyWithoutSig) +
    buildSignatureHtml_(emoji1) +
    '</div>'
  );

  lastMessage.replyAll(body, options);
  journaliserEnvoi_('Relance', '', recipient, thread.getId());
}

// ---------------------------------------------------------------
// JOURNAL DES ENVOIS (20/10/2026)
// ---------------------------------------------------------------
// Une ligne par message sortant réellement parti, dans l'onglet « Journal envois »
// (lisible par le contrôle santé, sans avoir besoin de Gmail). Ne bloque jamais
// un envoi : si l'écriture échoue, on passe outre.
const JOURNAL_ENVOIS_SHEET_NAME = 'Journal envois';
const JOURNAL_ENVOIS_HEADERS = ['Date', 'Heure', 'Type', 'Nom du SaaS', 'Destinataire', 'ID fil', 'Horodatage'];

function journaliserEnvoi_(type, saas, recipient, threadId) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sh = ss.getSheetByName(JOURNAL_ENVOIS_SHEET_NAME);
    if (!sh) {
      sh = ss.insertSheet(JOURNAL_ENVOIS_SHEET_NAME);
      sh.getRange(1, 1, 1, JOURNAL_ENVOIS_HEADERS.length).setValues([JOURNAL_ENVOIS_HEADERS]);
    }
    const now = new Date();
    sh.appendRow([
      Utilities.formatDate(now, CONFIG.TIME_ZONE, 'yyyy-MM-dd'),
      Utilities.formatDate(now, CONFIG.TIME_ZONE, 'HH:mm:ss'),
      type,
      saas || '',
      recipient || '',
      threadId || '',
      now.getTime()
    ]);
  } catch (error) {
    // Le journal ne doit jamais bloquer un envoi.
  }
}

// Garde-fou AVANT chaque envoi (20/10/2026). Renvoie null si l'envoi est permis,
// sinon le motif du refus (l'envoi est alors annulé par l'appelant).
// - hors plage : hors 8h-19h Paris ou week-end
// - rafale : 3 envois déjà partis dans les 5 dernières minutes
// - doublon : un envoi déjà parti à ce destinataire dans les 24 h (si dedupe)
// Une rafale ou un doublon mettent aussi MASTER_PAUSE à TRUE : c'est une anomalie.
function controleAvantEnvoi_(recipient, type, dedupe) {
  // Pause douce (24/10/2026) : après une rafale ou une erreur de quota Gmail, on
  // attend un peu au lieu de couper tout le moteur (MASTER_PAUSE reste manuel).
  const reste = cooldownRestantMin_();
  if (reste > 0) {
    return SOFT_PREFIX_ + 'pause douce encore ' + reste + ' min (' + (cooldownRaison_() || 'sécurité') + ')';
  }

  // Quota Gmail réel : Google indique combien d'envois il reste aujourd'hui.
  // Les envois automatiques (1er mail, relances) gardent une réserve pour tes
  // réponses manuelles ; les réponses IA et envois au clic peuvent l'utiliser.
  const quotaRestant = MailApp.getRemainingDailyQuota();
  setSetting_('QUOTA_GMAIL_RESTANT', quotaRestant + ' (lu à ' +
    Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'HH:mm') + ')');
  if (quotaRestant < 100) {
    logJournal_('quota', 'ℹ️ quota Gmail bas', 'restant=' + quotaRestant + ' (seuil 100) — ' + type);
  }
  if (quotaRestant < 20) {
    return SOFT_PREFIX_ + 'quota Gmail épuisé pour aujourd\'hui (restant ' + quotaRestant + ')';
  }
  // Priorité aux premiers mails (03/11/2026) : seule la relance laisse la réserve à tes réponses.
  const reserve = getNumberSetting_('QUOTA_RESERVE', 30);
  if (type === 'Relance' && quotaRestant < 20 + reserve) {
    return SOFT_PREFIX_ + 'quota réservé à tes réponses (restant ' + quotaRestant + ', réserve ' + reserve + ')';
  }

  const parisParts = Utilities.formatDate(new Date(), 'Europe/Paris', 'u H').split(' ');
  const dayOfWeek = Number(parisParts[0]);
  const hour = Number(parisParts[1]);
  if (dayOfWeek > 5 || hour < 8 || hour >= 19) {
    return 'hors plage d\'envoi (8h-19h Paris, jours ouvrés) : ' + type;
  }

  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(JOURNAL_ENVOIS_SHEET_NAME);
  if (!sh || sh.getLastRow() < 2) return null;

  const now = Date.now();
  const today = Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd');
  const values = sh.getRange(2, 1, sh.getLastRow() - 1, 7).getValues();
  let recent = 0;
  let aujourdhui = 0;
  let doublon = false;
  values.forEach(function (r) {
    const ts = Number(r[6]);
    if (!ts) return;
    if (now - ts < 5 * 60000) recent++;
    if (String(r[2]) !== 'Réponse IA' && Utilities.formatDate(new Date(ts), 'Europe/Paris', 'yyyy-MM-dd') === today) {
      aujourdhui++;
    }
    if (dedupe && now - ts < 24 * 3600000 &&
        String(r[4]).toLowerCase() === String(recipient).toLowerCase()) {
      doublon = true;
    }
  });

  // Plafond quotidien (hors réponses IA) : jamais plus que DAILY_LIMIT par jour.
  if (type !== 'Réponse IA' && aujourdhui >= getNumberSetting_('DAILY_LIMIT', 50)) {
    return 'plafond quotidien atteint : envois du jour déjà au maximum';
  }

  // Rafale : plus d'un passage complet (MAX_SENDS_PER_RUN_CEILING) en 5 minutes
  // = deux passages qui se chevauchent : anomalie.
  if (recent >= getNumberSetting_('MAX_SENDS_PER_RUN_CEILING', 13)) {
    setCooldown_(15, 'rafale');
    logJournal_('sécurité', '⏸️ rafale détectée : pause douce 15 min', type);
    return SOFT_PREFIX_ + 'rafale : trop d\'envois en 5 minutes, pause douce 15 min';
  }
  if (doublon) {
    // Seul ce destinataire est refusé ; le reste du moteur continue.
    logJournal_('sécurité', '⛔ doublon évité (seul cet envoi refusé)', recipient);
    return 'doublon : envoi déjà parti à ce destinataire dans les 24 h';
  }
  return null;
}

// ---------------------------------------------------------------
// QUOTA ADAPTATIF (24/10/2026)
// ---------------------------------------------------------------
// Principe : au lieu de tout couper (MASTER_PAUSE) à la moindre anomalie, le moteur
// - calcule un budget d'envois par passage d'après le quota Gmail restant,
// - ralentit/attend (pause douce) après une rafale ou une erreur de quota,
// - reprend seul. MASTER_PAUSE reste un interrupteur manuel uniquement.
const SOFT_PREFIX_ = 'SOFT: ';

function isSoftRefusal_(error) {
  return String(error && error.message || error).indexOf(SOFT_PREFIX_) === 0;
}

function isGmailQuotaError_(error) {
  return /Trop d.appels|too many times|invoked too many|limit exceeded|quota/i.test(
    String(error && error.message || error));
}

// 08/11/2026 : UNE seule recherche Gmail pour savoir quelles conversations ont
// reçu un message d'un prospect (60 derniers jours), au lieu de relire ~1000
// fils un par un (cause du quota de lecture atteint chaque jour).
// Renvoie un objet {idConversation: true}, ou null si la recherche échoue.
function conversationsAvecReponse_() {
  try {
    const trouvees = {};
    GmailApp.search('-from:' + CONFIG.SENDER_ALIAS + ' newer_than:60d', 0, 500)
      .forEach(function (thread) { trouvees[thread.getId()] = true; });
    return trouvees;
  } catch (error) {
    if (isGmailQuotaError_(error)) gererErreurQuotaGmail_(error);
    return null;
  }
}

// 03/11/2026 (correctif autonome, diagnostic pilote 16h35) : "plafond quotidien
// atteint" (controleAvantEnvoi_, DAILY_LIMIT compté tous types confondus hors
// Réponse IA) n'est ni un refus SOFT_PREFIX_ ni une erreur de quota Gmail, donc
// retombait dans le catch générique de processInitialQueue_/processFollowUps_,
// qui l'écrit comme une erreur PROPRE À CETTE LIGNE ("Erreur — vérifier Gmail
// avant nouvel essai") et, pour les premiers mails, décoche définitivement
// "Envoyer"/"À relancer" — alors que le prospect n'a rien de défectueux, c'est
// juste le plafond du jour qui est atteint. Conséquence observée dans Journal
// script : une fois le plafond touché, la boucle continuait sur TOUTES les
// lignes restantes de la file (parfois des dizaines), les décochait une par
// une avec le même message, et grignotait le budget d'exécution du passage au
// détriment de la détection de réponses (detectReplies_ coupé à 291/1001,
// 860/1001 lignes vérifiées le 03/11 16h03-16h23). Root cause probable : le
// compteur "remaining" de processInitialQueue_ (countInitialSendsToday_, lignes
// "Premier mail" du jour uniquement) peut rester > 0 alors que le compteur
// global de controleAvantEnvoi_ (Journal envois, tous types hors Réponse IA)
// a déjà atteint DAILY_LIMIT à cause des relances/opportunités envoyées le même
// jour. Non corrigé ici (changerait ce que DAILY_LIMIT compte) : seul le
// traitement de l'erreur est corrigé, à l'identique du refus SOFT_PREFIX_.
function isDailyCapReached_(error) {
  return String(error && error.message || error).indexOf('plafond quotidien atteint') === 0;
}

function setCooldown_(minutes, reason) {
  const props = PropertiesService.getScriptProperties();
  props.setProperty('COOLDOWN_UNTIL_MS', String(Date.now() + minutes * 60000));
  props.setProperty('COOLDOWN_REASON', reason || '');
}

function cooldownRestantMin_() {
  const until = Number(PropertiesService.getScriptProperties().getProperty('COOLDOWN_UNTIL_MS') || 0);
  return until > Date.now() ? Math.ceil((until - Date.now()) / 60000) : 0;
}

function cooldownRaison_() {
  return PropertiesService.getScriptProperties().getProperty('COOLDOWN_REASON') || '';
}

// Erreur Gmail de quota pendant un envoi : pause douce croissante (60 min, puis
// 120, puis jusqu'au lendemain) ; le rythme repart prudemment via la sonde existante.
//
// 30/10/2026 (correctif autonome — corrige le correctif du 29/10, qui a empêché
// TOUT envoi pendant >14h, de 20h35 le 29/10 à ce passage) : le correctif du
// 29/10 distinguait "échec d'ENVOI" de "échec de LECTURE seule" par le MOT dans
// le message d'erreur ("email." contre "gmail."), en supposant qu'un vrai échec
// d'envoi dirait toujours "email.". FAUX : ce fichier envoie exclusivement via
// GmailApp.sendEmail / thread.replyAll (jamais MailApp.sendEmail) — et Apps
// Script nomme TOUJOURS ce service "gmail" dans son message de quota, qu'il
// s'agisse d'un envoi (GmailApp.sendEmail) ou d'une lecture (GmailApp.search,
// thread.getMessages). Preuve dans Journal script ce matin (30/10, 08h05-10h14) :
// "premier mail ❌ VoiceClone AI — Trop d'appels... : gmail." quatre fois de
// suite — un vrai échec d'ENVOI, disant "gmail.", donc classé à tort "LECTURE
// seule (envoi non affecté)" par le correctif du 29/10 : aucune pause posée,
// aucune visibilité, le moteur retentait à l'identique à chaque passage sans
// jamais réussir un seul envoi, pendant que le quota d'ENVOI (MailApp) restait
// intact (98-99/100) — la distinction par MOT ne peut donc jamais fonctionner
// ici. Corrigé en distinguant par SITE D'APPEL plutôt que par le texte de
// l'erreur : les deux points d'appel qui suivent un vrai essai d'envoi
// (GmailApp.sendEmail en premier mail, thread.replyAll en relance) passent
// maintenant envoiReel=true et posent TOUJOURS la pause ci-dessous ; les points
// d'appel purement en lecture (detectReplies_, detectRepliesOpp_, recherche de
// fil pour une relance) ne passent rien (envoiReel reste false par défaut) et
// gardent l'ancien comportement : journalisé seulement, sans bloquer l'envoi.
function gererErreurQuotaGmail_(error, envoiReel) {
  const msg = String(error && error.message || error);
  const lectureSeule = !envoiReel && /gmail/i.test(msg) && !/\bemail\b/i.test(msg);

  if (lectureSeule) {
    logJournal_('quota', 'ℹ️ quota de LECTURE Gmail (envoi non affecté)', safeError_(error));
    return;
  }

  const props = PropertiesService.getScriptProperties();
  const todayKey = Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'yyyy-MM-dd');
  const key = 'QUOTA_HITS_' + todayKey;
  const hits = Number(props.getProperty(key) || 0) + 1;
  props.setProperty(key, String(hits));
  props.setProperty('QUOTA_BLOCKED', todayKey);
  const minutes = hits === 1 ? 60 : (hits === 2 ? 120 : 600);
  setCooldown_(minutes, 'quota Gmail atteint');
  logJournal_('quota', '⏸️ erreur quota Gmail : pause douce ' + minutes + ' min', safeError_(error));
}

// Budget d'envois pour CE passage : quota restant (moins la réserve) réparti sur
// les heures restantes de la plage d'envoi, borné par la limite par passage.
// pourPremiers (03/11/2026) : les premiers mails n'attendent pas la réserve (seul le plancher de 20 reste),
// les relances, elles, s'arrêtent au-dessus de la réserve.
function budgetPasse_(cap, pourPremiers) {
  if (cooldownRestantMin_() > 0) return 0;
  const quota = MailApp.getRemainingDailyQuota();
  const reserve = pourPremiers ? 0 : getNumberSetting_('QUOTA_RESERVE', 30);
  const dispo = Math.max(0, quota - 20 - reserve);
  const hour = Number(Utilities.formatDate(new Date(), 'Europe/Paris', 'H'));
  const endHour = getNumberSetting_('SEND_END_HOUR', 19);
  const heuresRestantes = Math.max(1, endHour - hour);
  // Un petit surplus (x1.5) évite de sous-consommer si des heures sont creuses.
  const parHeure = Math.ceil(dispo / heuresRestantes * 1.5);
  const budget = Math.min(dispo, parHeure);
  return cap === undefined ? budget : Math.min(cap, budget);
}

// ---------------------------------------------------------------
// RELANCES "INTÉGRATION PROMISE" (J+7 / J+14)
// ---------------------------------------------------------------
// Pour les prospects qui ONT répondu (souvent positivement : "on va
// l'ajouter", "transmis en interne", etc.) mais qui n'ont jamais coché
// « Voix ajoutée (confirmée) » depuis. Le cycle de relance normal
// (processFollowUps_) s'arrête dès qu'une réponse est reçue — ce qui
// laisse ces conversations sans aucune relance automatique derrière.
// Contrairement à sendFollowUp_, on envoie volontairement ALORS QU'il y a
// déjà eu une réponse externe (c'est le but), donc pas de garde-fou
// hasExternalReply_ ici.
function sendIntegrationReminder_(thread, recipient, body, skipDedupe) {
  if (!isValidEmail_(recipient)) {
    throw new Error('Adresse de relance intégration invalide.');
  }

  // skipDedupe : envoi manuel (clic d'Etienne). Le doublon est déjà bloqué par la
  // colonne « Relance intégration N envoyée » ; le contrôle 24 h mettrait sinon
  // MASTER_PAUSE à TRUE à tort (relance 1 puis 2 le même jour).
  const refusIntegration = controleAvantEnvoi_(recipient, 'Relance intégration', !skipDedupe);
  if (refusIntegration) throw new Error(refusIntegration);

  if (!thread) {
    throw new Error('Conversation introuvable : relance intégration bloquée.');
  }

  const messages = thread.getMessages();
  const lastMessage = messages[messages.length - 1];
  const options = mailOptions_();

  const bodyWithoutSig = body.split('\n\n' + buildSignaturePlainText_())[0];
  const emoji1 = getBoolSetting_('FORMAT_ENABLED') ? getSetting_('FORMAT_EMOJI_1').trim() : '';

  options.htmlBody = asciiSafeHtml_(
    '<div style="background:#ffffff;font-family:Arial,Helvetica,sans-serif;' +
    'font-size:14px;line-height:1.5;color:#202124;margin:0;">' +
    plainBodyToHtml_(bodyWithoutSig) +
    buildSignatureHtml_(emoji1) +
    '</div>'
  );

  lastMessage.replyAll(plainBody_(body).replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1'), options);
  journaliserEnvoi_('Relance intégration', '', recipient, thread.getId());
}

function integrationFollowUp1_(row) {
  const saas = String(row['Nom du SaaS'] || 'your team').trim();
  return fillTemplate_(getSetting_('TPL_INTEGRATION_FU1'), saas) +
    '\n\n' + buildSignaturePlainText_();
}

function integrationFollowUp2_(row) {
  const saas = String(row['Nom du SaaS'] || 'your team').trim();
  return fillTemplate_(getSetting_('TPL_INTEGRATION_FU2'), saas) +
    '\n\n' + buildSignaturePlainText_();
}

// Si le dernier message du fil vient de nous (et pas du prospect), renvoie le
// nombre de jours écoulés depuis ce message. Sinon renvoie null.
function joursDepuisNotreDernierMessage_(thread, recipient) {
  const msgs = thread.getMessages();
  if (!msgs.length || !recipient) return null;
  const last = msgs[msgs.length - 1];
  const from = String(last.getFrom() || '').toLowerCase();
  if (from.indexOf(String(recipient).toLowerCase()) !== -1) return null;
  return daysBetween_(last.getDate(), new Date());
}

// Relance les prospects qui ont répondu (positivement ou de façon neutre,
// mais pas un refus clair) et n'ont toujours pas coché « Voix ajoutée
// (confirmée) » : un rappel à J+7 depuis leur réponse, puis un dernier à
// J+14. Chaque étape n'est envoyée qu'une seule fois (colonnes dédiées).
//
// ARRÊT AUTOMATIQUE : dès que « Voix ajoutée (confirmée) » passe à TRUE —
// que ce soit coché à la main par Etienne, OU détecté automatiquement par
// l'IA de réponse (champ integration_confirmed dans processReplyAgentQueue_,
// ex. le prospect répond "it's live now") — cette fonction ignore
// immédiatement la ligne dès le prochain passage (voir le "continue" tout en
// haut de la boucle ci-dessous) : plus aucune relance J+7/J+14 ne part. La
// ligne est aussi migrée vers l'onglet « Partenaires actifs » au même moment
// par migrateConfirmedPartners_, donc une réponse positive confirmée arrête
// la relance ET fait avancer le prospect dans le même mouvement.
function processIntegrationReminders_(context) {
  // 18/11/2026 (décision d'Etienne) : relances de confirmation d'intégration
  // réactivées (SaaS qui ont reçu l'ID mais n'ont pas encore ajouté la voix).
  // Garde-fous : au plus 3 par passage, et rien si notre dernier message date
  // de plus de 30 jours. Réglage INTEGRATION_REMINDER_ENABLED.
  if (!getBoolSetting_('INTEGRATION_REMINDER_ENABLED')) return;

  const now = new Date();
  const j1 = getNumberSetting_('INTEGRATION_REMINDER_J1', 7);
  const j2 = getNumberSetting_('INTEGRATION_REMINDER_J2', 14);

  // Même plafond + délai que processFollowUps_, pour la même raison : éviter
  // qu'un gros lot de réponses reçues le même jour ne déclenche une rafale
  // de relances d'intégration en une seule minute.
  let remaining = Math.min(3, getNumberSetting_('MAX_FOLLOWUPS_PER_RUN', 10));

  for (let i = 0; i < context.rows.length && remaining > 0; i++) {
    const row = context.rows[i];

    if (!row['Nom du SaaS'] || row['Voix ajoutée (confirmée)'] === true) continue;
    if (!row['Dernière réponse']) continue;
    if (isPresentBanned_(row)) continue;

    const status = String(row['Statut prospection'] || '');

    if (/banni|doublon|partenaire actif/i.test(status)) continue;

    // Refus clair détecté par l'IA : on ne relance pas quelqu'un qui a dit non.
    if (/reject/i.test(String(row['Classification réponse IA'] || ''))) continue;

    // 20/10 : relance d'intégration UNIQUEMENT si le SaaS a accepté l'intégration
    // (classification A ou F) ET que nous lui avons déjà envoyé l'ID (statut « Envoyée »).
    // Ces relances ne concernent jamais les prospects sans réponse (relance classique).
    // 07/12/2026 : accepte aussi les valeurs courtes « A » / « F » (sans le libellé complet).
    if (!/DIRECT_INTEGRATION|TECHNICAL_INTEGRATION|^\s*[AF]\s*($|[^A-Za-z])/i.test(String(row['Classification réponse IA'] || ''))) continue;
    if (!/Envoyée/i.test(String(row['Statut réponse IA'] || ''))) continue;

    // Une réponse de l'IA est déjà programmée ou en attente de validation
    // pour ce fil : pas besoin d'un rappel automatique en plus en même temps.
    if (/programmée|à valider/i.test(String(row['Statut réponse IA'] || ''))) continue;

    // 22/10 : pas de relance tant que l'ID n'est pas réellement parti dans un mail envoyé.
    // Un brouillon en attente de validation ne lance aucun compte à rebours.
    if (String(row['Brouillon réponse IA'] || '').indexOf(VOICE_ID_CORENTIN) === -1) continue;

    const replyDate = toDate_(row['Dernière réponse']);
    if (!replyDate) continue;

    const age = daysBetween_(replyDate, now);
    const recipient = String(row['Email public'] || '').trim();
    const sheetRow = CONFIG.FIRST_DATA_ROW + i;
    const thread = getThreadSafely_(row['ID conversation']);

    // Garde-fou (20/10) : une relance ne part jamais moins de j1 jours après
    // NOTRE dernier message dans le fil (pas de relance juste après une réponse).
    const joursDepuisNous = thread ? joursDepuisNotreDernierMessage_(thread, recipient) : null;
    // Le compte à rebours part de NOTRE dernier message (l'envoi de l'ID). Si le SaaS a
    // écrit après nous, on ne relance pas : sa réponse doit être traitée d'abord.
    if (joursDepuisNous === null || joursDepuisNous < j1) continue;
    if (joursDepuisNous > 30) continue;

    try {
      if (joursDepuisNous >= j2 && !row['Relance intégration 2 envoyée']) {
        waitForSendSlot_();

        sendIntegrationReminder_(thread, recipient, integrationFollowUp2_(row));

        writeFields_(context, sheetRow, {
          'Relance intégration 2 envoyée': new Date()
        });

        remaining--;
      } else if (joursDepuisNous >= j1 && !row['Relance intégration 1 envoyée']) {
        waitForSendSlot_();

        sendIntegrationReminder_(thread, recipient, integrationFollowUp1_(row));

        writeFields_(context, sheetRow, {
          'Relance intégration 1 envoyée': new Date()
        });

        remaining--;
      }
    } catch (error) {
      writeFields_(context, sheetRow, {
        'Notes / prochaine action': 'Erreur relance intégration : ' + safeError_(error)
      });
    }
  }
}

// Version HTML "simple" du corps d'une relance : paragraphes aérés, liens en
// bleu, mais sans gras ni émoji ni bannière (contrairement au mail 1), pour
// garder l'aspect naturel d'une relance dans une conversation déjà entamée.
function plainBodyToHtml_(body) {
  return String(body)
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map(function (block) { return block.trim(); })
    .filter(Boolean)
    .map(function (paragraph) {
      const mdLinks = [];
      let text = escapeHtml_(paragraph)
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, function (m, label, url) {
        mdLinks.push('<a href="' + url + '" style="color:#1155cc;text-decoration:underline;">' + label + '</a>');
        return '\u0001' + (mdLinks.length - 1) + '\u0002';
      })
      .replace(/\n/g, '<br>');

      text = text.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/__(.+?)__/g, '<u>$1</u>');

      text = text.replace(/https?:\/\/[^\s<]+/g, function (url) {
        return '<a href="' + url + '" style="color:#1155cc;text-decoration:underline;">' + url + '</a>';
      });

      text = text.replace(/\u0001(\d+)\u0002/g, function (m, i) { return mdLinks[Number(i)]; });

      return '<p style="margin:0 0 16px 0;">' + text + '</p>';
    })
    .join('');
}

// ---------------------------------------------------------------
// MESSAGES (modèles lus dans l'onglet Réglages)
// ---------------------------------------------------------------

function fillTemplate_(template, saas) {
  return String(template)
    .replace(/\{SAAS\}/g, saas)
    .replace(/\{VOICE_ID\}/g, VOICE_ID)
    .replace(/\{URL\}/g, CONFIG.SAMPLES_URL)
    .replace(/\{OPTOUT\}/g, getSetting_('OPTOUT_LINE'));
}

// present    : Corentin déjà visible dans le catalogue du SaaS
// importable : le SaaS accepte un voice_id externe
// catalog    : catalogue de voix / ElevenLabs confirmé, Corentin absent
// new-stack  : rien de prouvé (Non vérifié)
function prospectMode_(row) {
  const corentin = String(row['Corentin'] || '').toLowerCase();
  const evidence = String(row['Preuve ElevenLabs'] || '').toLowerCase();

  if (/non vérifié|not verified|à vérifier/.test(corentin)) {
    return 'new-stack';
  }

  if (/exact|présent|present|retrouv|visible/.test(corentin)) {
    return 'present';
  }

  if (/importable/.test(corentin)) {
    return 'importable';
  }

  if (/catalogue|elevenlabs|voice.?id/.test(corentin + ' ' + evidence)) {
    return 'catalog';
  }

  return 'new-stack';
}

// BANNISSEMENT ABSOLU : si la voix de Corentin est déjà confirmée présente
// chez ce SaaS ("Exact confirmé"), on ne doit plus jamais lui envoyer un
// message de type « votre voix y est déjà, mettez-la en avant » — ni premier
// contact, ni relance. Cet incident (JSON2Video a retiré la voix de son
// catalogue après un tel message) a coûté du revenu réel. Cette fonction est
// le garde-fou unique, vérifié avant tout envoi (premier contact ET relances).
//
// Trois signaux indépendants bannissent une ligne, pour ne jamais dépendre
// d'un seul champ qu'une découverte externe (ChatGPT) pourrait mal remplir :
//   1) Corentin = Exact confirmé / présent (prospectMode_ === 'present')
//   2) Statut prospection contient « Partenaire actif » (y compris la
//      migration automatique « Partenaire actif ✅ (déplacé) »)
//   3) Le SaaS figure déjà, par son nom normalisé, dans l'onglet
//      « Partenaires actifs » — même si une nouvelle ligne dupliquée est
//      recréée plus tard par la découverte externe sans ces deux champs.
function isPresentBanned_(row) {
  if (prospectMode_(row) === 'present') return true;

  const statut = String(row['Statut prospection'] || '').trim().toLowerCase();
  if (/partenaire actif/.test(statut)) return true;
  // Négociation fermée (06/11/2026) : jamais plus de mail vers ce SaaS.
  if (/ne plus contacter/.test(statut)) return true;

  const name = normalizeName_(row['Nom du SaaS']);
  if (name && getKnownPartnerNames_()[name]) return true;

  return false;
}

// ---------------------------------------------------------------
// PASSAGE EN PARTENAIRE ACTIF (case « Voix ajoutée (confirmée) » cochée)
// ---------------------------------------------------------------

const PARTNERS_SHEET_NAME = 'Partenaires actifs';
const PARTNER_MIGRATED_STATUS = 'Partenaire actif ✅ (déplacé)';

// Cache mémoire (valable le temps d'une seule exécution du script) des noms
// de SaaS déjà listés dans l'onglet « Partenaires actifs », pour pouvoir
// vérifier isPresentBanned_ sur CHAQUE ligne sans relire la feuille à
// chaque fois. Fail open : si la lecture échoue, on ne bloque pas l'envoi
// pour autant (les signaux 1 et 2 restent actifs de toute façon).
let _knownPartnerNamesCache = null;

function getKnownPartnerNames_() {
  if (_knownPartnerNamesCache) return _knownPartnerNamesCache;

  const names = {};

  try {
    const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    const sheet = ss.getSheetByName(PARTNERS_SHEET_NAME);

    if (sheet) {
      const lastRow = sheet.getLastRow();

      if (lastRow >= 3) {
        sheet.getRange(3, 1, lastRow - 2, 1).getValues().forEach(function (line) {
          const name = normalizeName_(line[0]);
          if (name) names[name] = true;
        });
      }
    }
  } catch (error) {
    // Lecture impossible : on continue avec un cache vide pour cette
    // exécution plutôt que de faire planter l'envoi.
  }

  _knownPartnerNamesCache = names;
  return names;
}

function partnerCollabLabel_(row) {
  const label = {
    'catalog': 'Catalogue voix (ElevenLabs)',
    'importable': 'Voice ID importé',
    'new-stack': 'Intégration sur mesure',
    'present': 'Voix déjà présente'
  }[prospectMode_(row)];

  return label || 'Partenariat SaaS';
}

// Dès que la case « Voix ajoutée (confirmée) » est cochée pour un prospect
// (manuellement dans le Sheet, ou automatiquement par la réponse IA —
// voir processReplyAgentQueue_), ce prospect est : 1) ajouté à l'onglet
// « Partenaires actifs » du tableau de bord, 2) sorti du circuit de
// prospection (plus aucun premier mail ni relance ne lui sera envoyé).
// Idempotent : ne recrée jamais une ligne déjà présente côté
// « Partenaires actifs » et ignore les lignes déjà marquées migrées.
function migrateConfirmedPartners_(context) {
  const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  const sheet = ss.getSheetByName(PARTNERS_SHEET_NAME);

  if (!sheet) {
    console.log('Onglet "' + PARTNERS_SHEET_NAME + '" introuvable : migration ignorée.');
    return 0;
  }

  // Noms déjà présents dans l'onglet (à partir de la ligne 3, sous le
  // titre et l'en-tête), pour ne jamais ajouter deux fois le même SaaS.
  const existing = {};
  const lastRow = sheet.getLastRow();

  if (lastRow >= 3) {
    sheet.getRange(3, 1, lastRow - 2, 1).getValues().forEach(function (line) {
      const name = normalizeName_(line[0]);
      if (name) existing[name] = true;
    });
  }

  let moved = 0;

  context.rows.forEach(function (row, index) {
    if (!row['Nom du SaaS']) return;
    if (row['Voix ajoutée (confirmée)'] !== true) return;
    if (String(row['Statut prospection']).trim() === PARTNER_MIGRATED_STATUS) return;

    const name = String(row['Nom du SaaS']).trim();
    const key = normalizeName_(name);

    if (!existing[key]) {
      sheet.appendRow([
        name,
        '✅ Actif',
        partnerCollabLabel_(row),
        fmtDate_(new Date())
      ]);
      existing[key] = true;
      moved++;
    }

    writeFields_(context, CONFIG.FIRST_DATA_ROW + index, {
      'Statut prospection': PARTNER_MIGRATED_STATUS,
      'À relancer': false,
      'Prochaine relance': '',
      'Envoyer': false
    });
  });

  return moved;
}

// ---------------------------------------------------------------
// ENVOI AU CLIC : cases de l'onglet EN NÉGOCIATION (24/10/2026)
// ---------------------------------------------------------------
// Cocher « Relance 1 », « Relance 2 » ou « Partenariat activé » agit tout de suite,
// après une fenêtre de confirmation (évite un envoi par clic accidentel). Il faut un
// déclencheur « à la modification », installé UNE fois par activerEnvoiAuClic, sous
// le compte propriétaire du script (même règle que tous les autres déclencheurs).
const NEGO_EDIT_HANDLER = 'onEditNegociation_';
const NEGO_TRIGGER_OWNER = 'partnership.voiceover@corentin-cugnet.fr';

function activerEnvoiAuClic() {
  const self = Session.getEffectiveUser().getEmail().toLowerCase();

  if (self !== NEGO_TRIGGER_OWNER) {
    notify_(
      'Activation refusée : vous êtes connecté avec ' + self + '. Les déclencheurs doivent ' +
      'appartenir au compte ' + NEGO_TRIGGER_OWNER + '. Ouvrez le Sheet avec ce compte puis ' +
      'relancez cette action.'
    );
    return;
  }

  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === NEGO_EDIT_HANDLER) ScriptApp.deleteTrigger(trigger);
  });

  ScriptApp.newTrigger(NEGO_EDIT_HANDLER)
    .forSpreadsheet(CONFIG.SPREADSHEET_ID)
    .onEdit()
    .create();

  notify_(
    'Envoi au clic activé. Dans EN NÉGOCIATION, cocher une case de relance ou de ' +
    'partenariat demande une confirmation, puis agit tout de suite.'
  );
}

// Case « Fermer la négociation » (colonne L, 06/11/2026) : le SaaS passe au statut
// « Ne plus contacter », plus aucun mail ne lui part, et il sort de EN NÉGOCIATION.
const NE_PLUS_CONTACTER_STATUT = 'Ne plus contacter (fermée par Etienne)';

function fermerNegociationDepuisCase_(ss, range, sheet, row) {
  const nom = String(sheet.getRange(row, 2).getValue() || '').trim();
  const decocher = function () { range.setValue(false); };
  const avis = function (message) { ss.toast(message, 'EN NÉGOCIATION', 12); };

  if (!nom || nom === NEGO_HEADERS[0]) {
    decocher();
    return;
  }

  try {
    const ui = SpreadsheetApp.getUi();
    const reponse = ui.alert(
      'Fermer la négociation',
      'Fermer « ' + nom + ' » et le ranger dans « Ne plus contacter » ? Plus aucun mail ne partira vers ce SaaS.',
      ui.ButtonSet.YES_NO
    );
    if (reponse !== ui.Button.YES) {
      decocher();
      return;
    }
  } catch (error) {
    decocher();
    avis('Confirmation impossible : rien n’a été fait. ' + safeError_(error));
    return;
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    decocher();
    avis('Le moteur est occupé : réessayez dans une minute. Rien n’a été fait.');
    return;
  }

  try {
    assertRequiredHeaders_();
    const context = getContext_();
    const cle = normalizeName_(nom);
    const index = context.rows.findIndex(function (r) {
      return normalizeName_(r['Nom du SaaS']) === cle;
    });

    if (index === -1) {
      decocher();
      avis('« ' + nom + ' » introuvable dans Prospection : rien n’a été fait.');
      return;
    }

    writeFields_(context, CONFIG.FIRST_DATA_ROW + index, { 'Statut prospection': NE_PLUS_CONTACTER_STATUT });
    majSuiviOui_(context);
    avis('« ' + nom + ' » fermé : plus aucun contact, il sort de la négociation.');
  } catch (error) {
    decocher();
    avis('Erreur, rien n’a été modifié : ' + safeError_(error));
  } finally {
    lock.releaseLock();
  }
}

function onEditNegociation_(e) {
  if (!e || !e.range) return;

  const range = e.range;
  const sheet = range.getSheet();

  if (sheet.getName() !== NEGO_SHEET_NAME) return;

  const row = range.getRow();
  const col = range.getColumn();

  if (row >= 6 && col === 1 && range.getNumRows() === 1 && range.getNumColumns() === 1 && range.getValue() === true) {
    fermerNegociationDepuisCase_(e.source, range, sheet, row);
    return;
  }

  if (row < 6 || col < 10 || col > 12) return;
  if (range.getNumRows() !== 1 || range.getNumColumns() !== 1) return;
  if (range.getValue() !== true) return;

  const nom = String(sheet.getRange(row, 2).getValue() || '').trim();
  const ss = e.source;

  const decocher = function () { range.setValue(false); };
  const avis = function (message) { ss.toast(message, 'EN NÉGOCIATION', 12); };

  if (!nom || nom === NEGO_HEADERS[0]) {
    decocher();
    return;
  }

  const n = col === 10 ? 1 : (col === 11 ? 2 : 0);

  // Confirmation avant toute action : sans réponse « Oui », rien ne part.
  try {
    const ui = SpreadsheetApp.getUi();
    const question = n
      ? 'Envoyer la relance ' + n + ' de confirmation d’ID à « ' + nom + ' » maintenant ?'
      : 'Passer « ' + nom + ' » en partenaire actif ?';

    if (ui.alert('Confirmer', question, ui.ButtonSet.YES_NO) !== ui.Button.YES) {
      decocher();
      return;
    }
  } catch (error) {
    decocher();
    avis('Confirmation impossible : rien n’a été fait. ' + safeError_(error));
    return;
  }

  const lock = LockService.getScriptLock();

  if (!lock.tryLock(30000)) {
    decocher();
    avis('Le moteur est occupé : réessayez dans une minute. Rien n’a été fait.');
    return;
  }

  try {
    assertRequiredHeaders_();

    const context = getContext_();
    const cle = normalizeName_(nom);
    const index = context.rows.findIndex(function (r) {
      return normalizeName_(r['Nom du SaaS']) === cle;
    });

    if (index === -1) {
      decocher();
      avis('« ' + nom + ' » introuvable dans Prospection : rien n’a été fait.');
      return;
    }

    if (!n) {
      writeFields_(context, CONFIG.FIRST_DATA_ROW + index, { 'Voix ajoutée (confirmée)': true });
      migrateConfirmedPartners_(context);
      majSuiviOui_(context);
      avis('« ' + nom + ' » est maintenant dans Partenaires actifs.');
      return;
    }

    if (getBoolSetting_('MASTER_PAUSE')) {
      decocher();
      avis('⏸ MASTER_PAUSE est à TRUE : aucune relance envoyée.');
      return;
    }

    assertSenderAlias_();

    const message = envoyerRelanceConfirmationID_(context, context.rows[index], index, n);

    if (/envoyée ✅|déjà envoyée/.test(message)) {
      range.setValue(true);
    } else {
      decocher();
    }

    avis(message);
  } catch (error) {
    decocher();
    avis('Erreur, rien n’a été envoyé : ' + safeError_(error));
  } finally {
    lock.releaseLock();
  }
}

// Menu : applique tout de suite les cases « Partenariat activé » cochées dans
// l'onglet EN NÉGOCIATION (sinon elles sont prises en compte au passage horaire).
// Les SaaS cochés passent dans « Partenaires actifs » et sortent de l'onglet.
function appliquerCasesPartenariatNow() {
  assertRequiredHeaders_();

  const context = getContext_();
  const resultats = majSuiviOui_(context, { envoyer: true }) || [];

  notify_(
    'Cases appliquées. Les SaaS cochés « Partenariat activé » sont passés dans « ' +
    PARTNERS_SHEET_NAME + ' ».' +
    (resultats.length ? '\n\nRelances de confirmation d’ID :\n' + resultats.join('\n') : '')
  );
}

// Menu : déplacement immédiat, sans attendre le passage horaire automatique.
function migratePartnersNow() {
  assertRequiredHeaders_();

  const context = getContext_();
  const moved = migrateConfirmedPartners_(context);

  notify_(
    moved
      ? moved + ' partenaire(s) déplacé(s) vers « ' + PARTNERS_SHEET_NAME + ' ».'
      : 'Aucun nouveau partenaire à déplacer (aucune case « Voix ajoutée (confirmée) » ' +
        'non traitée).'
  );
}

function buildInitialDraft_(row) {
  const saas = String(row['Nom du SaaS'] || 'your product').trim();

  const keys = {
    'present': 'TPL_PRESENT',
    'catalog': 'TPL_CATALOG',
    // Fusionné avec « catalog » : la confirmation "voice_id externe accepté"
    // en BYOK ne veut pas dire que la voix est déjà listée publiquement, donc
    // même message d'ouverture que « catalogue, Corentin absent ».
    'importable': 'TPL_CATALOG',
    'new-stack': 'TPL_NEWSTACK'
  };

  const mode = prospectMode_(row);
  const draft = fillTemplate_(getSetting_(keys[mode]), saas);
  const subject = fillTemplate_(
    getSetting_(mode === 'new-stack' ? 'SUBJECT_NEWSTACK' : 'SUBJECT_MAIN'),
    saas
  );

  return /^Subject:/m.test(draft)
    ? draft.replace(/^Subject:.*$/m, function () { return 'Subject: ' + subject; })
    : 'Subject: ' + subject + '\n\n' + draft;
}

function followUp1_(row) {
  const saas = String(row['Nom du SaaS'] || 'your team').trim();
  const keys = {
    'present': 'FU1_PRESENT',
    'new-stack': 'FU1_PLATFORM',
    'catalog': 'FU1_LIBRARY',
    'importable': 'FU1_LIBRARY'
  };

  return fillTemplate_(getSetting_(keys[prospectMode_(row)]), saas) +
    '\n\n' + buildSignaturePlainText_();
}

function followUp2_(row) {
  const saas = String(row['Nom du SaaS'] || 'your team').trim();
  const keys = {
    'present': 'FU2_PRESENT',
    'new-stack': 'FU2_PLATFORM',
    'catalog': 'FU2_LIBRARY',
    'importable': 'FU2_LIBRARY'
  };

  return fillTemplate_(getSetting_(keys[prospectMode_(row)]), saas) +
    '\n\n' + buildSignaturePlainText_();
}

// ---------------------------------------------------------------
// DÉCOUVERTE QUOTIDIENNE (API Claude + recherche web + vérifications)
// ---------------------------------------------------------------

function discoverProspectsDaily() {
  const lock = LockService.getScriptLock();

  if (!lock.tryLock(30000)) return;

  const startedAt = Date.now();

  try {
    const enriched = prepareBaseDaily_();
    const summary = discoverProspects_(120000);

    logHistory_('Découverte auto', {
      seconds: Math.round((Date.now() - startedAt) / 1000),
      enriched: enriched.found.length,
      proposed: summary.proposed,
      added: summary.added.length,
      rejected: summary.rejected.length,
      notes: summary.errors.join(' | ')
    });
  } catch (error) {
    saveDiscoveryFailure_(error);
    logHistory_('Découverte auto', { notes: safeError_(error) });
  } finally {
    lock.releaseLock();
  }
}

function saveDiscoveryFailure_(error) {
  PropertiesService.getScriptProperties().setProperty(
    'LAST_DISCOVERY',
    JSON.stringify({
      date: new Date().toISOString(),
      added: [],
      rejected: [],
      errors: [safeError_(error)],
      segments: [],
      details: [],
      proposed: 0
    })
  );
}

function discoverProspectsNow() {
  const lock = LockService.getScriptLock();

  if (!lock.tryLock(30000)) {
    throw new Error('Traitement en cours. Réessayez ensuite.');
  }

  let summary;

  try {
    summary = discoverProspects_();
  } finally {
    lock.releaseLock();
  }

  notify_(
    summary.added.length + ' prospect(s) ajouté(s), ' +
    summary.rejected.length + ' écarté(s)' +
    (summary.errors.length
      ? '. Erreurs : ' + summary.errors.join(' | ')
      : '.') +
    (summary.added.length
      ? ' Ajoutés : ' + summary.added.join(', ')
      : '')
  );
}

function discoverProspects_(budgetMs) {
  const budget = budgetMs || 240000;
  const props = PropertiesService.getScriptProperties();
  const apiKey = props.getProperty('ANTHROPIC_API_KEY');

  if (!apiKey) {
    throw new Error(
      'Clé API Claude absente (menu Prospection > Enregistrer la clé API Claude).'
    );
  }

  assertRequiredHeaders_();

  const started = Date.now();
  const context = getContext_();
  const known = buildKnownIndex_(context);
  const segments = getSegments_();

  if (!segments.length) {
    throw new Error('Aucun segment dans l’onglet Réglages (SEGMENT_1...).');
  }

  const maxCalls = getNumberSetting_('DISCOVERY_MAX_CALLS', 3);
  const perCall = getNumberSetting_('DISCOVERY_PER_CALL', 3);

  let index = Number(props.getProperty('SEGMENT_INDEX') || 0);

  const summary = {
    date: new Date().toISOString(),
    added: [],
    rejected: [],
    errors: [],
    segments: [],
    details: [],
    proposed: 0
  };

  for (let call = 0; call < maxCalls; call++) {
    if (Date.now() - started > budget) break;

    const segment = segments[index % segments.length];
    index++;

    summary.segments.push(segment.label);

    let candidates = [];

    try {
      candidates = askClaudeForProspects_(
        apiKey,
        segment,
        perCall,
        known.domains
      );
    } catch (error) {
      summary.errors.push(safeError_(error));
      continue;
    }

    if (!candidates.length) {
      summary.errors.push(
        'Aucun prospect exploitable pour « ' + segment.label + ' ». ' +
        'Réponse de Claude : ' + LAST_RAW_.slice(0, 500)
      );
    }

    summary.proposed += candidates.length;

    candidates.forEach(function (candidate) {
      if (Date.now() - started > budget + 80000) return;

      const result = qualifyCandidate_(candidate, segment, known);

      summary.details.push({
        segment: segment.label,
        name: String(candidate && candidate.name || '?').slice(0, 60),
        site: String(candidate && candidate.site || '').slice(0, 80),
        claimedStatus: result.diag.claimedStatus,
        finalStatus: result.diag.finalStatus,
        claimedEmail: result.diag.claimedEmail.slice(0, 60),
        emailVerified: result.diag.emailVerified,
        contactOk: result.diag.contactOk,
        result: result.ok ? 'Ajouté' : 'Écarté',
        reason: result.ok ? '' : result.reason
      });

      if (!result.ok) {
        summary.rejected.push(
          String(candidate && candidate.name || '?') + ' (' + result.reason + ')'
        );
        return;
      }

      appendProspectRow_(context, result.fields);
      known.add(result.host, result.fields['Nom du SaaS']);
      summary.added.push(
        result.fields['Nom du SaaS'] +
        (result.fields['Envoyer'] ? '' : ' [à valider]')
      );
    });
  }

  props.setProperty('SEGMENT_INDEX', String(index % segments.length));

  let stored = JSON.stringify(summary);

  if (stored.length > 8500) {
    stored = JSON.stringify(Object.assign({}, summary, { details: [] }));
  }

  props.setProperty('LAST_DISCOVERY', stored);

  return summary;
}

function buildKnownIndex_(context) {
  const hosts = {};
  const names = {};

  context.rows.forEach(function (row) {
    [row['Site'], row['Domaine canonique']].forEach(function (value) {
      const host = hostOf_(value);
      if (host) hosts[host] = true;
    });

    const name = normalizeName_(row['Nom du SaaS']);
    if (name) names[name] = true;
  });

  return {
    domains: Object.keys(hosts),
    has: function (host, name) {
      return !!(hosts[host] || names[normalizeName_(name)]);
    },
    add: function (host, name) {
      if (host) {
        hosts[host] = true;
        this.domains = Object.keys(hosts);
      }
      const normalized = normalizeName_(name);
      if (normalized) names[normalized] = true;
    }
  };
}

function hostOf_(value) {
  const match = String(value || '')
    .toLowerCase()
    .match(/^(?:https?:\/\/)?([a-z0-9.-]+\.[a-z]{2,})/);

  return match ? match[1].replace(/^www\./, '') : '';
}

function normalizeName_(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function askClaudeForProspects_(apiKey, segment, count, knownDomains) {
  const system =
    'Tu es l’analyste de prospection de Corentin AI Voice. Tu cherches des ' +
    'SaaS réels et vérifiables à qui proposer d’ajouter la voix française ' +
    '« Corentin — Young and Dynamic » (ElevenLabs Voice ID ' + VOICE_ID + ').\n' +
    'RÈGLES ABSOLUES :\n' +
    '- Ne retenir que des SaaS actifs dont le site officiel montre une ' +
    'génération vidéo ou vocale avec voix off.\n' +
    '- N’invente JAMAIS une adresse e-mail, une intégration ou une ' +
    'compatibilité. Un e-mail n’est valable que s’il est écrit tel quel sur ' +
    'une page publique officielle (partenariats, business, sales, produit ou ' +
    'support), avec l’URL exacte de cette page.\n' +
    '- Pas d’adresse personnelle, pas d’adresse déduite d’un modèle.\n' +
    '- Ne pas présumer d’un besoin français sans indice.\n' +
    '- Statuts autorisés : exact (Voice ID exact trouvé sur une source ' +
    'officielle), importable (la documentation officielle accepte un ' +
    'voice_id ElevenLabs externe), catalog (ElevenLabs explicitement mentionné ' +
    'et catalogue de voix, Corentin absent), unverified (rien de prouvé).\n' +
    '- Aucune affirmation chiffrée, aucun « numéro 1 ».\n' +
    '- Réponds UNIQUEMENT par un tableau JSON, sans texte autour ni balises.';

  const user =
    'Segment : ' + segment.label + '\n' +
    'Marchés / langues à explorer : ' + segment.languages + '\n' +
    'Nombre de prospects voulus : ' + count + ' (moins si peu sont solides).\n' +
    'Domaines DÉJÀ dans la base, à exclure : ' +
    (knownDomains.slice(0, 200).join(', ') || 'aucun') + '\n\n' +
    'Format de chaque élément :\n' +
    '{"name":"","site":"https://...","language":"EN","type":"","precise_type":"",' +
    '"elevenlabs_status":"exact|importable|catalog|unverified",' +
    '"evidence_url":"","evidence_note":"","email":"","email_source_url":"",' +
    '"contact_url":"","priority":3}\n' +
    'Laisse une chaîne vide quand une information n’est pas confirmée.';

  const messages = [{ role: 'user', content: user }];
  let text = '';
  let stopReason = '';

  for (let turn = 0; turn < 3; turn++) {
    const response = UrlFetchApp.fetch(CONFIG.API_URL, {
      method: 'post',
      contentType: 'application/json',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': CONFIG.API_VERSION
      },
      payload: JSON.stringify({
        model: getSetting_('MODEL') || 'claude-sonnet-5',
        max_tokens: 8000,
        system: system,
        tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }],
        messages: messages
      }),
      muteHttpExceptions: true
    });

    const code = response.getResponseCode();
    const data = JSON.parse(response.getContentText());

    if (code !== 200) {
      throw new Error(
        'API Claude ' + code + ' : ' +
        String(data && data.error && data.error.message || 'erreur')
      );
    }

    text = (data.content || [])
      .filter(function (block) { return block.type === 'text'; })
      .map(function (block) { return block.text; })
      .join('\n');

    stopReason = String(data.stop_reason || '');

    if (data.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: data.content });
      continue;
    }

    break;
  }

  LAST_RAW_ = '[fin=' + stopReason + '] ' + String(text).replace(/\s+/g, ' ');

  return extractJsonArray_(text);
}

// Récupère les objets complets d'un tableau JSON coupé (réponse arrêtée par max_tokens).
function salvageJsonObjects_(text) {
  const value = String(text || '');
  const start = value.indexOf('[');

  if (start < 0) return [];

  const objects = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  let objectStart = -1;

  for (let i = start + 1; i < value.length; i++) {
    const ch = value[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      if (depth === 0) objectStart = i;
      depth++;
    } else if (ch === '}') {
      depth--;

      if (depth === 0 && objectStart >= 0) {
        try {
          objects.push(JSON.parse(value.slice(objectStart, i + 1)));
        } catch (error) {
          // objet illisible : on l'ignore
        }

        objectStart = -1;
      }
    }
  }

  return objects;
}

function extractJsonArray_(text) {
  const value = String(text || '');
  const end = value.lastIndexOf(']');

  if (end >= 0) {
    let start = value.indexOf('[');
    let tries = 0;

    while (start >= 0 && start < end && tries < 40) {
      try {
        const parsed = JSON.parse(value.slice(start, end + 1));

        if (Array.isArray(parsed)) return parsed;
      } catch (error) {
        // On essaie le « [ » suivant (texte d'introduction avec crochets).
      }

      start = value.indexOf('[', start + 1);
      tries++;
    }
  }

  return salvageJsonObjects_(value);
}

function fetchPage_(url) {
  const clean = String(url || '').trim();

  if (!/^https?:\/\//i.test(clean)) {
    return { ok: false, text: '' };
  }

  try {
    const response = UrlFetchApp.fetch(clean, {
      muteHttpExceptions: true,
      followRedirects: true,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CorentinVoiceCheck/1.0)' }
    });

    const code = response.getResponseCode();

    return {
      ok: code >= 200 && code < 400,
      text: String(response.getContentText() || '')
        .slice(0, 600000)
        .replace(/&#0*64;|&commat;/gi, '@')
        .toLowerCase()
    };
  } catch (error) {
    return { ok: false, text: '' };
  }
}

// Dernier filet de sécurité avant envoi : revisite le site du prospect (et
// ses pages de preuve déjà connues) et cherche l'ID ElevenLabs exact de
// Corentin dans le HTML. Sert de backstop indépendant du système externe de
// découverte (ChatGPT), au cas où la voix aurait été ajoutée APRÈS la
// découverte du prospect, ou si la colonne "Corentin" a été mal renseignée.
// Fail open : si aucune page ne répond, on ne bloque pas l'envoi pour autant.
function recheckVoicePresence_(row) {
  const needle = String(VOICE_ID || '').trim().toLowerCase();

  if (!needle) return { checked: false, present: false, url: '' };

  const candidates = [
    row['Catalogue public'],
    row['Preuve ElevenLabs'],
    row['Page de contact'],
    row['Site']
  ];

  const seen = {};
  let anyFetched = false;

  for (let i = 0; i < candidates.length; i++) {
    const clean = String(candidates[i] || '').trim();

    if (!clean || seen[clean]) continue;
    seen[clean] = true;

    const page = fetchPage_(clean);

    if (!page.ok) continue;
    anyFetched = true;

    if (page.text.indexOf(needle) !== -1) {
      return { checked: true, present: true, url: clean };
    }
  }

  return { checked: anyFetched, present: false, url: '' };
}

function emailVerified_(email, urls, host) {
  const value = String(email || '').trim().toLowerCase();

  if (!isValidEmail_(value)) return false;
  if (/^(no-?reply|do-?not-?reply)@/.test(value)) return false;

  const domain = value.split('@')[1];

  if (
    !(domain === host || domain.endsWith('.' + host) || host.endsWith('.' + domain))
  ) {
    return false;
  }

  const seen = {};

  return urls.some(function (url) {
    const clean = String(url || '').trim();

    if (!clean || seen[clean]) return false;
    seen[clean] = true;

    const page = fetchPage_(clean);
    return page.ok && page.text.indexOf(value) !== -1;
  });
}

function qualifyCandidate_(candidate, segment, known) {
  const diag = {
    claimedStatus: String(candidate && candidate.elevenlabs_status || ''),
    finalStatus: '',
    claimedEmail: String(candidate && candidate.email || ''),
    emailVerified: false,
    contactOk: false
  };

  if (!candidate || !candidate.name || !candidate.site) {
    return { ok: false, diag: diag, reason: 'données incomplètes' };
  }

  const name = clean_(candidate.name).slice(0, 80);
  const host = hostOf_(candidate.site);

  if (!host) return { ok: false, diag: diag, reason: 'site invalide' };

  const blocked = String(getSetting_('BLOCKLIST_DOMAINS'))
    .toLowerCase()
    .split(',')
    .map(function (item) { return item.trim(); })
    .filter(Boolean);

  if (blocked.indexOf(host) !== -1) {
    return { ok: false, diag: diag, reason: 'domaine bloqué' };
  }

  if (known.has(host, name)) {
    return { ok: false, diag: diag, reason: 'doublon' };
  }

  const site = fetchPage_(candidate.site);

  if (!site.ok) return { ok: false, diag: diag, reason: 'site inaccessible' };

  if (!/(video|vidéo|voice|voix|tts|text.to.speech|narrat)/.test(site.text)) {
    return { ok: false, diag: diag, reason: 'aucune fonction vidéo/voix visible' };
  }

  // Statut de preuve : vérifié dans le script, jamais amélioré, seulement dégradé.
  const labels = {
    exact: 'Exact confirmé',
    importable: 'Importable par ID',
    catalog: 'Catalogue ElevenLabs',
    unverified: 'Non vérifié'
  };

  let status = labels[String(candidate.elevenlabs_status || '').toLowerCase()] ||
    'Non vérifié';

  if (status !== 'Non vérifié') {
    const evidence = fetchPage_(candidate.evidence_url);
    let confirmed = false;

    if (evidence.ok) {
      if (status === 'Exact confirmé') {
        confirmed = evidence.text.indexOf(VOICE_ID.toLowerCase()) !== -1;
      } else if (status === 'Importable par ID') {
        confirmed =
          evidence.text.indexOf('elevenlabs') !== -1 &&
          /voice[_\s-]?id/.test(evidence.text);
      } else {
        confirmed = evidence.text.indexOf('elevenlabs') !== -1;
      }
    }

    if (!confirmed) status = 'Non vérifié';
  }

  let emailOk = emailVerified_(
    candidate.email,
    [candidate.email_source_url, candidate.contact_url, candidate.site],
    host
  );

  let finalEmail = emailOk ? String(candidate.email).trim().toLowerCase() : '';

  if (!emailOk) {
    finalEmail = findEmailOnSite_(candidate.site, candidate.contact_url);
    emailOk = !!finalEmail;
  }

  const contactPage = fetchPage_(candidate.contact_url);

  const emailCell = emailOk
    ? finalEmail
    : (contactPage.ok
        ? 'Formulaire — ' + String(candidate.contact_url).trim()
        : 'Non public');

  diag.finalStatus = status;
  diag.emailVerified = emailOk;
  diag.contactOk = contactPage.ok;

  // BANNISSEMENT ABSOLU : un SaaS où la voix est déjà confirmée présente ne
  // doit jamais être mis en envoi auto, ni recevoir un message « mettez-la
  // en avant » — voir isPresentBanned_.
  const autoSend = status !== 'Exact confirmé' && emailOk && getBoolSetting_('AUTO_SEND');

  const preuve = status === 'Non vérifié'
    ? 'Non vérifié'
    : clean_(candidate.evidence_note || 'Source officielle').slice(0, 200);

  const actions = {
    'Exact confirmé': 'Banni — voix déjà présente, ne pas contacter',
    'Importable par ID': 'Proposer un preset FR',
    'Catalogue ElevenLabs': 'Demander ajout à la liste publique',
    'Non vérifié': 'Vérifier la compatibilité voix externe'
  };

  const today = Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'yyyy-MM-dd');
  const priority = Math.min(5, Math.max(1, Number(candidate.priority) || 3));

  const fields = {
    'Type de SaaS': clean_(candidate.type || segment.label).slice(0, 120),
    'Nom du SaaS': name,
    'Site': String(candidate.site).trim(),
    'Email public': emailCell,
    'Message de contact': buildInitialDraft_({
      'Nom du SaaS': name,
      'Corentin': status,
      'Preuve ElevenLabs': preuve
    }),
    'Envoyer': autoSend,
    'À relancer': false,
    'Statut prospection': status === 'Exact confirmé' ? 'Banni — voix déjà présente' : 'À contacter',
    'Zone / langue': clean_(candidate.language).slice(0, 60),
    'Type précis': clean_(candidate.precise_type).slice(0, 200),
    'Corentin': status,
    'Action recommandée': actions[status],
    'Priorité': priority,
    'Preuve ElevenLabs': preuve,
    'Page de contact': String(candidate.contact_url || candidate.site).trim(),
    'Source preuve': String(candidate.evidence_url || '').trim(),
    'Date vérification': today,
    'Notes / prochaine action':
      'Ajouté automatiquement le ' + today + ' — ' + segment.label +
      (autoSend ? '' : ' — à traiter manuellement (pas d’e-mail vérifié ou envoi auto désactivé)')
  };

  return { ok: true, fields: fields, host: host, diag: diag };
}

// Adresses génériques utiles, par ordre de préférence. Aucune adresse déduite :
// l'adresse doit être écrite telle quelle sur une page du site officiel.
const EMAIL_PREFIXES = [
  'partnerships', 'partners', 'partner', 'business', 'bd', 'sales', 'product',
  'hello', 'contact', 'support', 'info', 'team'
];

function findEmailOnSite_(site, contactUrl) {
  const host = hostOf_(site);

  if (!host) return '';

  const base = String(site).trim().replace(/^(https?:\/\/[^\/]+).*$/i, '$1');
  const urls = [];

  [contactUrl, base + '/contact', base + '/contact-us', base + '/about',
    base + '/support', base + '/legal', base + '/mentions-legales', base + '/'
  ].forEach(function (url) {
    const clean = String(url || '').trim();

    if (/^https?:\/\//i.test(clean) && urls.indexOf(clean) === -1) {
      urls.push(clean);
    }
  });

  const found = {};

  for (let i = 0; i < urls.length; i++) {
    const page = fetchPage_(urls[i]);

    if (!page.ok) continue;

    (page.text.match(/[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}/g) || []).forEach(
      function (email) {
        const domain = email.split('@')[1];

        if (domain === host || domain.endsWith('.' + host)) {
          found[email] = true;
        }
      }
    );

    if (Object.keys(found).length) break;
  }

  const emails = Object.keys(found);

  for (let p = 0; p < EMAIL_PREFIXES.length; p++) {
    const match = emails.filter(function (email) {
      return email.split('@')[0] === EMAIL_PREFIXES[p];
    });

    if (match.length) return match[0];
  }

  return '';
}

function nextProspectId_(context) {
  let max = 0;

  context.rows.forEach(function (row) {
    const match = String(row['ID prospect'] || '').match(/^P-(\d+)$/);
    if (match) max = Math.max(max, Number(match[1]));
  });

  return 'P-' + ('0000' + (max + 1)).slice(-4);
}

// Première ligne dont « Nom du SaaS » est vide, en partant du haut.
// (getLastRow() est faussé par les cases à cocher pré-remplies en bas.)
function firstFreeRow_(context) {
  const sheet = context.sheet;
  const column = context.map['Nom du SaaS'];
  const count = sheet.getMaxRows() - CONFIG.FIRST_DATA_ROW + 1;

  if (count <= 0) return CONFIG.FIRST_DATA_ROW;

  const values = sheet
    .getRange(CONFIG.FIRST_DATA_ROW, column, count, 1)
    .getValues();

  for (let i = 0; i < values.length; i++) {
    if (!String(values[i][0] || '').trim()) {
      return CONFIG.FIRST_DATA_ROW + i;
    }
  }

  return CONFIG.FIRST_DATA_ROW + values.length;
}

// Retire les balises (ex. <cite ...>) que la recherche web glisse dans le texte.
function clean_(value) {
  return String(value || '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function appendProspectRow_(context, fields) {
  const sheet = context.sheet;
  const lastColumn = sheet.getLastColumn();
  const newRow = firstFreeRow_(context);

  // Plus de ligne libre dans la feuille : on en ajoute et on copie le format.
  if (newRow > sheet.getMaxRows()) {
    sheet.insertRowsAfter(sheet.getMaxRows(), newRow - sheet.getMaxRows());

    if (newRow > CONFIG.FIRST_DATA_ROW) {
      const source = sheet.getRange(newRow - 1, 1, 1, lastColumn);
      const target = sheet.getRange(newRow, 1, 1, lastColumn);

      source.copyTo(target, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
      source.copyTo(target, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
    }
  }

  const all = {};
  all['ID prospect'] = nextProspectId_(context);
  Object.keys(fields).forEach(function (key) { all[key] = fields[key]; });

  const rowObject = {};

  Object.keys(all).forEach(function (header) {
    const column = context.map[header];

    if (!column) return;

    sheet.getRange(newRow, column).setValue(all[header]);
    rowObject[header] = all[header];
  });

  const index = newRow - CONFIG.FIRST_DATA_ROW;

  if (index < context.rows.length) {
    context.rows[index] = rowObject;
  } else if (index === context.rows.length) {
    context.rows.push(rowObject);
  }
}

// ---------------------------------------------------------------
// RAPPORT QUOTIDIEN
// ---------------------------------------------------------------

function sendDailyReport() {
  const context = getContext_();
  const to = String(getSetting_('REPORT_TO')).trim() ||
    Session.getEffectiveUser().getEmail();

  if (!isValidEmail_(to)) {
    throw new Error('Adresse de rapport invalide.');
  }

  const report = buildDailyReport_(context);

  GmailApp.sendEmail(to, report.subject, report.body, {
    name: 'Machine de prospection'
  });
}

function sendDailyReportNow() {
  sendDailyReport();
  notify_('Rapport envoyé.');
}

function buildDailyReport_(context) {
  const since = Date.now() - 24 * 3600 * 1000;

  function recent(value) {
    const date = toDate_(value);
    return !!date && date.getTime() >= since;
  }

  const rows = context.rows.filter(function (row) { return row['Nom du SaaS']; });

  const sent = rows.filter(function (row) { return recent(row['Date envoi']); });
  const fu1 = rows.filter(function (row) { return recent(row['Relance 1 envoyée']); });
  const fu2 = rows.filter(function (row) { return recent(row['Relance 2 envoyée']); });
  const replies = rows.filter(function (row) { return recent(row['Dernière réponse']); });

  const errors = rows.filter(function (row) {
    return /^(erreur|bloqué)/i.test(String(row['État envoi'] || ''));
  });

  const queue = rows.filter(function (row) {
    return row['Envoyer'] === true && !row['Date envoi'];
  });

  // Combien seront réellement tentés aujourd'hui, pas juste combien attendent
  // en file (qui peut être un gros chiffre qui s'étale sur plusieurs jours).
  const todayStr = Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'yyyy-MM-dd');

  function isToday(value) {
    const date = toDate_(value);
    return !!date && Utilities.formatDate(date, CONFIG.TIME_ZONE, 'yyyy-MM-dd') === todayStr;
  }

  const sentToday = rows.filter(function (row) { return isToday(row['Date envoi']); }).length;
  const dailyLimit = getNumberSetting_('DAILY_LIMIT', 50);
  const remainingToday = Math.max(0, dailyLimit - sentToday);
  const plannedToday = Math.min(queue.length, remainingToday);

  const toContact = rows.filter(function (row) {
    return String(row['Statut prospection']).trim() === 'À contacter' &&
      !row['Date envoi'];
  });

  const toContactWithEmail = toContact.filter(function (row) {
    return isValidEmail_(String(row['Email public'] || '').trim());
  });

  const contactedTotal = rows.filter(function (row) { return row['Date envoi']; }).length;
  const repliesTotal = rows.filter(function (row) { return row['Dernière réponse']; }).length;
  const bounces = recentBounceCount_(context);
  const maxBounces = getNumberSetting_('MAX_BOUNCES_PAUSE', 3);

  let discovery = null;

  try {
    discovery = JSON.parse(
      PropertiesService.getScriptProperties().getProperty('LAST_DISCOVERY') || 'null'
    );
  } catch (error) {
    discovery = null;
  }

  function names(list) {
    return list.length
      ? list.map(function (row) { return row['Nom du SaaS']; }).join(', ')
      : 'aucun';
  }

  const lines = [];

  lines.push('RAPPORT DES DERNIÈRES 24 H');
  lines.push('');
  lines.push('Envois');
  lines.push('- Premiers e-mails : ' + sent.length + ' (' + names(sent) + ')');
  lines.push('- Relances 1 : ' + fu1.length + ' | Relances 2 : ' + fu2.length);
  lines.push('- Réponses reçues : ' + replies.length + ' (' + names(replies) + ')');
  lines.push('- Rebonds sur 3 jours : ' + bounces);
  lines.push('- Erreurs : ' + errors.length + (errors.length ? ' (' + names(errors) + ')' : ''));
  lines.push('');
  lines.push('Découverte');

  if (discovery) {
    lines.push('- Dernière exécution : ' + discovery.date);
    lines.push('- Segments : ' + (discovery.segments.join(' ; ') || 'aucun'));
    lines.push('- Ajoutés : ' + (discovery.added.join(', ') || 'aucun'));
    lines.push('- Écartés : ' + discovery.rejected.length +
      (discovery.rejected.length ? ' (' + discovery.rejected.slice(0, 8).join(' ; ') + ')' : ''));

    if (discovery.errors.length) {
      lines.push('- Erreurs : ' + discovery.errors.join(' | '));
    }
  } else {
    lines.push('- Aucune exécution enregistrée.');
  }

  lines.push('');
  lines.push('File');
  lines.push('- 📅 Programmés pour AUJOURD’HUI (' + todayStr + ') : ' + plannedToday +
    ' (déjà envoyés aujourd’hui : ' + sentToday + ' / limite ' + dailyLimit + ')');
  lines.push('- En attente d’envoi automatique (total, plusieurs jours) : ' + queue.length);
  lines.push('- « À contacter » : ' + toContact.length +
    ' (dont ' + toContactWithEmail.length + ' avec e-mail valide)');
  lines.push('');
  lines.push('Totaux');
  lines.push('- Prospects contactés : ' + contactedTotal);
  lines.push('- Réponses : ' + repliesTotal +
    (contactedTotal ? ' (' + Math.round(100 * repliesTotal / contactedTotal) + ' %)' : ''));
  lines.push('');
  lines.push('État');
  lines.push('- Envoi automatique (AUTO_SEND) : ' + (getBoolSetting_('AUTO_SEND') ? 'actif' : 'désactivé'));
  lines.push('- Interrupteur général (MASTER_PAUSE) : ' + (getBoolSetting_('MASTER_PAUSE') ? '⚠ EN PAUSE' : 'actif'));
  lines.push('- Fenêtre d’envoi : ' +
    (getBoolSetting_('WEEKDAYS_ONLY') ? 'lun-ven' : '7j/7') + ', ' +
    getSetting_('SEND_START_HOUR') + 'h-' + getSetting_('SEND_END_HOUR') + 'h (Paris)');
  lines.push('- Délai entre envois (SEND_DELAY_MS) : ' + getNumberSetting_('SEND_DELAY_MS', 18000) + ' ms');
  lines.push('- Max envois / passage (MAX_SENDS_PER_RUN) : ' + getNumberSetting_('MAX_SENDS_PER_RUN', 5));
  lines.push('- Relance 2 (FOLLOWUP_2_ENABLED) : ' + (getBoolSetting_('FOLLOWUP_2_ENABLED') ? 'active' : 'désactivée'));

  if (bounces >= maxBounces) {
    lines.push('- ℹ ' + bounces + ' rebond(s) récent(s) (3 j) — informatif uniquement, ' +
      'les envois ne sont plus suspendus pour ça (vérification d’adresse active avant envoi).');
  }

  lines.push('');
  lines.push('Réputation d’envoi (Google Postmaster Tools)');

  try {
    const pmStats = fetchPostmasterTrafficStats_();
    const pmScore = computePostmasterScore_(pmStats);

    if (!pmScore) {
      lines.push('- Pas encore de données disponibles (délai Postmaster ~1-2 jours, ou domaine ' +
        'pas encore assez de volume).');
    } else {
      lines.push('- Score du ' + pmScore.date + ' : ' + pmScore.score + '/100 ' +
        '(réputation domaine : ' + pmScore.domainReputation + ')');
      lines.push('- Plaintes spam destinataires : ' +
        (pmScore.spamRatioPct === null ? 'inconnu' : pmScore.spamRatioPct + ' %'));
      lines.push('- Authentification SPF/DKIM/DMARC : ' +
        (pmScore.authPct === null ? 'inconnu' : pmScore.authPct + ' %'));
      lines.push('- Erreurs de livraison : ' + pmScore.deliveryErrorPct + ' %');

      const adjustment = applyPostmasterAdjustment_(pmScore);

      if (adjustment) {
        lines.push('- Volume ajusté en conséquence : ' + Math.round(adjustment.ratio * 100) +
          ' % du rythme normal → DAILY_LIMIT=' + adjustment.newLimit +
          ', MAX_SENDS_PER_RUN=' + adjustment.newRun);
      } else {
        lines.push('- Ajustement automatique désactivé (POSTMASTER_AUTO_ADJUST = FALSE).');
      }
    }
  } catch (error) {
    lines.push('- ⚠ Impossible de lire Postmaster Tools : ' + safeError_(error));
  }

  lines.push('');
  lines.push('Diagnostic — rafale d’envoi');

  const burstCheck = detectSendBurst_(rows, since);

  if (burstCheck.count < 2) {
    lines.push('- Pas assez d’envois sur 24h pour vérifier l’espacement.');
  } else if (burstCheck.minGapSeconds < 10) {
    lines.push('- ⚠ Écart minimum observé entre deux envois : ' + burstCheck.minGapSeconds +
      ' s (entre "' + burstCheck.minGapPair[0] + '" et "' + burstCheck.minGapPair[1] +
      '"). Ça ressemble à une rafale — vérifier SEND_DELAY_MS et le code déployé.');
  } else {
    lines.push('- OK : écart minimum entre deux envois = ' + burstCheck.minGapSeconds + ' s.');
  }

  lines.push('');
  lines.push('Diagnostic — version du code');

  const codeCheck = checkCodeVersion_();

  if (codeCheck.changed) {
    lines.push('- ℹ Code mis à jour depuis le dernier rapport : "' + codeCheck.previous +
      '" → "' + codeCheck.current + '". Vérifier qu’un envoi de test a bien été fait après le collage.');
  } else {
    lines.push('- Version inchangée depuis le dernier rapport (' + codeCheck.current + ').');
  }

  lines.push('');
  lines.push('Diagnostic — dernier mail 1 réellement envoyé');
  lines.push(lastSentSampleLines_().join('\n'));

  const day = Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'dd/MM/yyyy');

  return {
    subject: 'Prospection Corentin AI Voice — rapport du ' + day,
    body: lines.join('\n')
  };
}

// Regarde tous les envois des dernières 24h (1ers mails + relances) et
// renvoie l'écart minimum observé entre deux envois consécutifs, pour
// détecter un pattern de rafale (le bug corrigé le 10/10 : 15 mails en
// 12 secondes à cause d'un Utilities.sleep(800) au lieu du réglage
// SEND_DELAY_MS).
function detectSendBurst_(rows, since) {
  const events = [];

  rows.forEach(function (row) {
    ['Date envoi', 'Relance 1 envoyée', 'Relance 2 envoyée'].forEach(function (field) {
      const date = toDate_(row[field]);

      if (date && date.getTime() >= since) {
        events.push({ at: date.getTime(), label: String(row['Nom du SaaS'] || '?') + ' (' + field + ')' });
      }
    });
  });

  events.sort(function (a, b) { return a.at - b.at; });

  let minGapSeconds = Infinity;
  let minGapPair = ['', ''];

  for (let i = 1; i < events.length; i++) {
    const gap = Math.round((events[i].at - events[i - 1].at) / 1000);

    if (gap < minGapSeconds) {
      minGapSeconds = gap;
      minGapPair = [events[i - 1].label, events[i].label];
    }
  }

  return {
    count: events.length,
    minGapSeconds: isFinite(minGapSeconds) ? minGapSeconds : null,
    minGapPair: minGapPair
  };
}

// Compare CONFIG.CODE_VERSION à la dernière valeur vue par un rapport
// précédent (stockée dans les propriétés du script). Signale un changement
// de code sans bloquer quoi que ce soit — c'est une information, pas une
// alerte en soi.
function checkCodeVersion_() {
  const props = PropertiesService.getScriptProperties();
  const previous = props.getProperty('LAST_REPORTED_CODE_VERSION') || '';
  const current = CONFIG.CODE_VERSION;

  props.setProperty('LAST_REPORTED_CODE_VERSION', current);

  return {
    changed: !!previous && previous !== current,
    previous: previous || '(aucune valeur précédente)',
    current: current
  };
}

// Relit l'échantillon du dernier mail 1 sauvegardé par saveLastSentSample_,
// pour que le rapport quotidien affiche en clair ce qui part vraiment.
function lastSentSampleLines_() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty('LAST_SENT_SAMPLE');

    if (!raw) return ['- Aucun mail 1 enregistré pour le moment.'];

    const sample = JSON.parse(raw);

    return [
      '- Envoyé le : ' + sample.at,
      '- Objet : ' + sample.subject,
      '- Début du corps : ' + sample.bodyExcerpt.replace(/\n+/g, ' / ') + '…'
    ];
  } catch (error) {
    return ['- Échantillon illisible : ' + safeError_(error)];
  }
}

// ---------------------------------------------------------------
// OUTILS
// ---------------------------------------------------------------

function getContext_() {
  const sheet = SpreadsheetApp
    .openById(CONFIG.SPREADSHEET_ID)
    .getSheetByName(CONFIG.SHEET_NAME);

  if (!sheet) {
    throw new Error('Onglet Prospection introuvable.');
  }

  const lastColumn = sheet.getLastColumn();

  const headers = sheet
    .getRange(CONFIG.HEADER_ROW, 1, 1, lastColumn)
    .getDisplayValues()[0];

  const map = {};

  headers.forEach(function (header, index) {
    if (header) map[header] = index + 1;
  });

  const rowCount = Math.max(
    0,
    sheet.getLastRow() - CONFIG.FIRST_DATA_ROW + 1
  );

  const values = rowCount
    ? sheet.getRange(
        CONFIG.FIRST_DATA_ROW,
        1,
        rowCount,
        lastColumn
      ).getValues()
    : [];

  const rows = values.map(function (line) {
    const object = {};

    headers.forEach(function (header, index) {
      if (header) object[header] = line[index];
    });

    return object;
  });

  return {
    sheet: sheet,
    headers: headers,
    map: map,
    rows: rows
  };
}

function writeFields_(context, row, fields) {
  Object.keys(fields).forEach(function (header) {
    const column = context.map[header];

    if (!column) {
      throw new Error(
        'Colonne manquante : ' + header
      );
    }

    const cell = context.sheet.getRange(row, column);

    if (
      [
        'État envoi',
        'Date envoi',
        'Relance 1 envoyée',
        'Relance 2 envoyée',
        'ID conversation',
        'Erreur envoi',
        'Statut prospection',
        'Dernier message IA (ID)',
        'Classification réponse IA',
        'Brouillon réponse IA',
        'Statut réponse IA'
      ].indexOf(header) !== -1
    ) {
      cell.clearDataValidations();
    }

    cell.setValue(fields[header]);

    const index = row - CONFIG.FIRST_DATA_ROW;

    if (index >= 0 && context.rows[index]) {
      context.rows[index][header] = fields[header];
    }
  });
}

function assertRequiredHeaders_() {
  const context = getContext_();

  [
    'Nom du SaaS',
    'Site',
    'Email public',
    'Message de contact',
    'Envoyer',
    'À relancer',
    'Statut prospection',
    'Canal utilisé',
    'Date du premier contact',
    'Prochaine relance',
    'Dernière réponse',
    'Résultat commercial',
    'État envoi',
    'Date envoi',
    'Relance 1 envoyée',
    'Relance 2 envoyée',
    'ID conversation',
    'Erreur envoi'
  ].forEach(function (header) {
    if (!context.map[header]) {
      throw new Error(
        'Colonne manquante : ' + header
      );
    }
  });
}

// Cache mémoire valable pour la durée d'une seule exécution du script :
// GmailApp.getAliases() est rappelée à l'identique à chaque fil vérifié dans
// detectReplies_ / detectRepliesOpp_ / sendFollowUp_ / getLastExternalReply_,
// soit jusqu'à plusieurs centaines d'appels Gmail strictement identiques par
// passage horaire une fois que le nombre de prospects « en attente de
// réponse » grandit. Repéré le 19/10/2026 comme cause du blocage Gmail
// (« Service invoked too many times for one day: gmail » / « Trop d'appels
// pour ce service aujourd'hui : gmail ») qui a empêché tout envoi les 17 et
// 18/10. Ces variables repartent à null à chaque nouvelle exécution du
// script (aucun risque de valeur périmée entre deux passages).
let RAW_ALIASES_CACHE_ = null;

function getRawAliases_() {
  if (RAW_ALIASES_CACHE_ === null) {
    RAW_ALIASES_CACHE_ = GmailApp.getAliases();
  }

  return RAW_ALIASES_CACHE_;
}

let OWN_ADDRESSES_CACHE_ = null;

function getOwnAddresses_() {
  if (!OWN_ADDRESSES_CACHE_) {
    OWN_ADDRESSES_CACHE_ = getRawAliases_()
      .concat([
        CONFIG.SENDER_ALIAS,
        Session.getEffectiveUser().getEmail()
      ])
      .map(function (email) {
        return String(email || '').toLowerCase();
      });
  }

  return OWN_ADDRESSES_CACHE_;
}

function assertSenderAlias_() {
  const self = Session.getEffectiveUser().getEmail().toLowerCase();

  // Compte principal (ex. compte Workspace dédié) : rien à vérifier.
  if (self === CONFIG.SENDER_ALIAS.toLowerCase()) return;

  const aliases = getRawAliases_().map(
    function (email) {
      return email.toLowerCase();
    }
  );

  if (
    aliases.indexOf(
      CONFIG.SENDER_ALIAS.toLowerCase()
    ) === -1
  ) {
    throw new Error(
      'Ajoutez d’abord ' + CONFIG.SENDER_ALIAS +
      ' dans Gmail > Paramètres > Comptes et importation > ' +
      'Envoyer des e-mails en tant que.'
    );
  }
}

function mailOptions_() {
  return {
    from: CONFIG.SENDER_ALIAS,
    name: CONFIG.SENDER_NAME,
    replyTo: CONFIG.SENDER_ALIAS
  };
}

// Format "vrai mail" : texte simple aligné à gauche, pas de bannière
// publicitaire pleine largeur (ça fait trop newsletter/pub). La photo/bannière
// n'est plus insérée automatiquement — voir sendWithOptionalSignaturePhoto_
// si une petite photo de signature (type portrait, pas une bannière) doit
// être ajoutée un jour.
function initialMailOptions_(body) {
  const options = mailOptions_();

  options.htmlBody = asciiSafeHtml_(
    '<div style="background:#ffffff;font-family:Arial,Helvetica,sans-serif;' +
    'font-size:16px;line-height:1.5;color:#222;margin:0;">' +
    formatBodyHtml_(body) +
    '</div>'
  );

  return options;
}

// Apps Script encode mal les émojis (caractères hors du plan de base) dans les e-mails HTML :
// ils arrivent en « ������ ». On les écrit donc en références numériques (&#128231;),
// qui ne dépendent d'aucun encodage.
function asciiSafeHtml_(html) {
  let out = '';

  for (const ch of String(html)) {
    const code = ch.codePointAt(0);

    out += code > 127 ? '&#' + code + ';' : ch;
  }

  return out;
}

function escapeRegex_(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Mise en forme du corps : paragraphes aérés, gras ciblé (réglage FORMAT_BOLD),
// la question principale entièrement en gras sur son propre paragraphe, et les
// liens en simple lien bleu (jamais en bouton). Le texte brut (secours) reste
// sans mise en forme — seule la version HTML change ici.
function formatBodyHtml_(body) {
  const paragraphs = String(body)
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map(function (block) { return block.trim(); })
    .filter(Boolean);

  const enabled = getBoolSetting_('FORMAT_ENABLED');

  const boldPhrases = enabled
    ? getSetting_('FORMAT_BOLD')
        .split('|')
        .map(function (phrase) { return phrase.trim(); })
        .filter(Boolean)
    : [];

  const emoji1 = enabled ? getSetting_('FORMAT_EMOJI_1').trim() : '';
  const emoji2 = enabled ? getSetting_('FORMAT_EMOJI_2').trim() : '';
  let emoji2Used = false;

  return paragraphs.map(function (paragraph) {
    // 02/12/2026 : les liens [texte](adresse) sont mis de côté (marqueurs) pour ne pas être
    // re-transformés par la détection d'URL en clair plus bas (sinon liens imbriqués cassés).
    const mdLinks = [];
    let text = escapeHtml_(paragraph)
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, function (m, label, url) {
        mdLinks.push('<a href="' + url + '" style="color:#1155cc;text-decoration:underline;">' + label + '</a>');
        return '\u0001' + (mdLinks.length - 1) + '\u0002';
      })
      .replace(/\n/g, '<br>');

    // Markdown **gras** (utilisé par l'IA de réponse automatique, entre
    // autres) converti en vrai gras HTML — sinon les astérisques
    // apparaissent tels quels dans le mail reçu.
    text = text.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

    // 08/11/2026 : __texte__ = souligné dans la version HTML du mail 1.
    text = text.replace(/__(.+?)__/g, '<u>$1</u>');

    // Toute URL en clair devient un simple lien bleu (jamais un bouton).
    text = text.replace(/https?:\/\/[^\s<]+/g, function (url) {
      const prefix = (!emoji2Used && emoji2) ? emoji2 + ' ' : '';
      emoji2Used = true;
      return prefix + '<a href="' + url + '" style="color:#1155cc;text-decoration:underline;">' + url + '</a>';
    });

    boldPhrases.forEach(function (phrase) {
      const safe = escapeHtml_(phrase);
      text = text.replace(new RegExp(escapeRegex_(safe)), function (match) {
        return '<strong>' + match + '</strong>';
      });
    });

    // La question principale (ligne qui se termine par « ? ») ressort
    // entièrement en gras, quel que soit le modèle utilisé.
    const isQuestion = /\?\s*$/.test(paragraph) && paragraph.indexOf('\n') === -1;
    const inner = isQuestion ? '<strong>' + text + '</strong>' : text;

    return '<p style="margin:0 0 20px 0;">' +
      inner.replace(/\u0001(\d+)\u0002/g, function (m, i) { return mdLinks[Number(i)]; }) +
      '</p>';
  }).join('') + buildSignatureHtml_(emoji1) + buildBannerHtml_();
}

// Signature HTML du mail 1 : nom, tagline, puis liens (site + Instagram) dans
// une barre d'accent verticale. Ajoutée après le texte (qui se termine par
// « Best, » tout seul) — le « Best, » fait partie du corps, pas de la
// signature, qui elle est toujours identique et générée ici pour rester
// cohérente sans devoir être recopiée dans chaque modèle.
function buildSignatureHtml_(emoji1) {
  const prefix = emoji1 ? emoji1 + ' ' : '';

  return '<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:4px 0 0 0;">' +
    '<tr><td style="border-left:3px solid #202124;padding:2px 0 2px 14px;">' +
    '<strong style="font-size:14px;color:#202124;">Corentin Cugnet</strong><br>' +
    '<span style="font-size:13px;color:#5f6368;">' + prefix + 'French voice-over</span><br>' +
    '<span style="font-size:13px;">' +
    '<a href="https://corentinvoice.live/" style="color:#5f6368;text-decoration:underline;">corentinvoice.live</a>' +
    '&nbsp;&middot;&nbsp;' +
    '<a href="https://www.instagram.com/corentin_n1_voice_/?hl=fr" style="color:#5f6368;text-decoration:underline;">Instagram</a>' +
    '</span>' +
    '</td></tr></table>';
}

// Signature texte (relances, envoyées en texte brut sans HTML) : mêmes
// informations que buildSignatureHtml_, sans mise en forme.
function buildSignaturePlainText_() {
  return [
    'Corentin Cugnet',
    'French voice-over',
    'corentinvoice.live · instagram.com/corentin_n1_voice_'
  ].join('\n');
}

// Bannière en bas de chaque mail (réglage SIG_PHOTO) : image pleine largeur,
// pas de photo de signature ni de retour à la ligne forcé — juste un visuel
// de marque après le texte, comme une image de présentation classique.
function buildBannerHtml_() {
  const banner = getSetting_('SIG_PHOTO').trim();

  if (!banner) return '';

  return '<p style="margin:12px 0 0 0;">' +
    '<img src="' + banner + '" alt="" ' +
    'style="max-width:100%;width:480px;height:auto;display:block;border-radius:8px;">' +
    '</p>';
}

// Conserve un échantillon du dernier mail 1 réellement envoyé (objet + 400
// premiers caractères du corps), relu par le rapport quotidien. Sert
// uniquement de garde-fou de diagnostic, jamais utilisé pour l'envoi.
function saveLastSentSample_(subject, body) {
  try {
    PropertiesService.getScriptProperties().setProperty(
      'LAST_SENT_SAMPLE',
      JSON.stringify({
        at: new Date().toISOString(),
        subject: String(subject || ''),
        bodyExcerpt: String(body || '').slice(0, 400)
      })
    );
  } catch (error) {
    // Diagnostic seulement : une erreur ici ne doit jamais bloquer l'envoi.
  }
}

function escapeHtml_(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseDraft_(value) {
  const text = String(value || '')
    .replace(/\r\n/g, '\n')
    .trim();

  const match = text.match(
    /^Subject:\s*(.+)\n+/i
  );

  if (!match) {
    return {
      subject: '',
      body: text
    };
  }

  return {
    subject: match[1].trim(),
    body: text.slice(match[0].length).trim()
  };
}

function findSentThread_(recipient, subject) {
  const cleanSubject = String(subject)
    .replace(/["\\]/g, ' ')
    .trim();

  const threads = GmailApp.search(
    'in:sent to:' + recipient +
    ' subject:"' + cleanSubject + '"',
    0,
    5
  );

  return threads.length ? threads[0] : null;
}

function getThreadSafely_(threadId) {
  if (!threadId) return null;

  try {
    return GmailApp.getThreadById(
      String(threadId)
    );
  } catch (error) {
    return null;
  }
}

// Détecte les réponses AUTOMATIQUES de boîte mail (absence du bureau, accusé
// de réception d'un système de ticket type Zendesk/Freshdesk, etc.) pour ne
// jamais les confondre avec une vraie réponse humaine : ni pour marquer
// « Dernière réponse », ni pour déclencher l'agent IA (qui répondrait sinon
// à un robot — inutile, et risque de boucle robot-contre-robot).
function isAutoResponderMessage_(message) {
  try {
    const autoSubmitted = String(message.getHeader('Auto-Submitted') || '').toLowerCase();
    if (autoSubmitted && autoSubmitted !== 'no') return true;

    const precedence = String(message.getHeader('Precedence') || '').toLowerCase();
    if (/auto_reply|bulk/.test(precedence)) return true;

    if (message.getHeader('X-Autoreply') || message.getHeader('X-Autorespond')) {
      return true;
    }
  } catch (error) {
    // En-têtes indisponibles : on retombe sur le texte ci-dessous.
  }

  const subject = String(message.getSubject() || '').toLowerCase();
  const snippet = String(message.getPlainBody() || '').slice(0, 400).toLowerCase();
  const text = subject + ' ' + snippet;

  return /out of office|automatic reply|auto-reply|auto reply|absence du bureau|r[ée]ponse automatique|en cong[ée]|away from (the office|my desk)|currently (away|out|unavailable)|we('| )ve received your (message|request|email)|your (ticket|request) (has been|was) (created|received|opened)|thank you for (contacting|reaching out to) us|this is an automated (message|response|reply)|ticket #?\d+ (has been|was) created|we will get back to you (shortly|soon|as soon as possible)|expected response time|this (message|email)? ?has been (sent|forwarded) to (our|the) (support|team)|(our|the) support team (will|has)|we (aim|try|typically respond|strive) to (respond|reply) within|response time (for|is) (email )?support|a (member of our|support) team will (get back|respond|reach out)/i.test(text);
}

function hasExternalReply_(thread) {
  const own = getOwnAddresses_();

  return thread.getMessages().some(
    function (message) {
      const from = extractEmail_(
        message.getFrom()
      );

      return (
        from &&
        own.indexOf(from) === -1 &&
        !/mailer-daemon|postmaster/.test(from) &&
        !message.isDraft() &&
        !isAutoResponderMessage_(message)
      );
    }
  );
}

function countInitialSendsToday_(context) {
  const today = Utilities.formatDate(
    new Date(),
    CONFIG.TIME_ZONE,
    'yyyy-MM-dd'
  );

  return context.rows.filter(function (row) {
    if (!row['Date envoi']) return false;

    return Utilities.formatDate(
      new Date(row['Date envoi']),
      CONFIG.TIME_ZONE,
      'yyyy-MM-dd'
    ) === today;
  }).length;
}

function toDate_(value) {
  if (!value) return null;

  const date = value instanceof Date ? value : new Date(value);

  return isNaN(date.getTime()) ? null : date;
}

function isValidEmail_(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
    String(value || '').trim()
  );
}

// Vérifie une adresse via l'API MyEmailVerifier juste avant le premier envoi,
// pour éviter les rebonds dus à des adresses scrapées invalides/fermées.
// Volontairement "fail-open" : si l'API est indisponible, en erreur, ou si le
// quota est dépassé, on considère l'adresse comme sûre et on envoie quand
// même (la vérification est un filet de sécurité en plus, pas un nouveau
// point de blocage pour toute la file). Seul un résultat EXPLICITE "invalide"
// bloque l'envoi.
function verifyEmailAddress_(email) {
  const apiKey = String(getSetting_('EMAIL_VERIFY_API_KEY') || '').trim();

  if (!apiKey) {
    return { checked: false, safe: true, raw: 'Clé API absente' };
  }

  try {
    // 10/11/2026 : l'ancienne adresse (/verifyapi/verifysingle/clé/email) renvoyait une
    // page web, jamais un verdict : le vérificateur ne vérifiait rien depuis le début.
    // Adresse officielle : GET /verifier/validate_single/{email}/{clé}.
    const url = 'https://client.myemailverifier.com/verifier/validate_single/' +
      encodeURI(email) + '/' + encodeURIComponent(apiKey);

    const response = UrlFetchApp.fetch(url, {
      method: 'get',
      muteHttpExceptions: true
    });

    const code = response.getResponseCode();
    const text = response.getContentText();

    if (code < 200 || code >= 300) {
      console.log('Vérification email (' + email + ') : HTTP ' + code + ' — ' + text.slice(0, 200));
      return { checked: false, safe: true, raw: 'HTTP ' + code };
    }

    let data;

    try {
      data = JSON.parse(text);
    } catch (parseError) {
      console.log('Vérification email (' + email + ') : réponse non JSON — ' + text.slice(0, 200));
      return { checked: false, safe: true, raw: text.slice(0, 200) };
    }

    // Les noms de champs exacts de MyEmailVerifier n'ont pas pu être confirmés
    // depuis cet environnement (API non accessible pour un test direct) — on
    // couvre les variantes les plus probables (Status / status, Safe_To_Send).
    const status = String(data.Status || data.status || '').trim();
    const safeToSend = String(data.Safe_To_Send || data.safe_to_send || '').toLowerCase();

    const explicitlyInvalid = /^invalid$/i.test(status) || safeToSend === 'false';
    const explicitlySafe = safeToSend === 'true' || /^valid$/i.test(status);

    if (explicitlyInvalid) {
      return { checked: true, safe: false, raw: status || text.slice(0, 200) };
    }

    // Statut inconnu/ambigu (ex. "Unknown", "Catch-All") → on n'est pas sûr
    // que ce soit mauvais, donc on laisse passer plutôt que de bloquer un
    // prospect valide par excès de prudence.
    return {
      checked: true,
      safe: true,
      valid: explicitlySafe,
      raw: (status || (explicitlySafe ? 'valid' : text.slice(0, 200))) +
        (data.Diagnosis ? ' · ' + String(data.Diagnosis).slice(0, 60) : '') +
        (data.Role_Based ? ' · rôle=' + data.Role_Based : '')
    };
  } catch (error) {
    console.log('Vérification email (' + email + ') : erreur — ' + safeError_(error));
    return { checked: false, safe: true, raw: safeError_(error) };
  }
}

// ---------------------------------------------------------------
// GOOGLE POSTMASTER TOOLS — score de réputation d'envoi réel (pas une
// estimation locale : ce que Gmail voit vraiment chez les destinataires).
// Nécessite que le domaine CONFIG.SENDER_DOMAIN soit vérifié sur
// https://postmaster.google.com par le même compte qui possède ce script
// (fait le 15/10/2026). Les données Postmaster ont ~1-2 jours de retard :
// on essaie hier, puis avant-hier si absent.
// ---------------------------------------------------------------

function fetchPostmasterTrafficStats_() {
  const token = ScriptApp.getOAuthToken();
  const base = 'https://gmailpostmastertools.googleapis.com/v1beta1/domains/' +
    encodeURIComponent(CONFIG.SENDER_DOMAIN) + '/trafficStats/';

  for (let daysAgo = 1; daysAgo <= 3; daysAgo++) {
    const day = new Date(Date.now() - daysAgo * 86400000);
    const dateStr = Utilities.formatDate(day, CONFIG.TIME_ZONE, 'yyyyMMdd');

    const response = UrlFetchApp.fetch(base + dateStr, {
      method: 'get',
      headers: { Authorization: 'Bearer ' + token },
      muteHttpExceptions: true
    });

    const code = response.getResponseCode();

    if (code === 200) {
      const data = JSON.parse(response.getContentText());
      data._dateUsed = Utilities.formatDate(day, CONFIG.TIME_ZONE, 'yyyy-MM-dd');
      return data;
    }

    if (code !== 404) {
      console.log('Postmaster Tools (' + dateStr + ') : HTTP ' + code + ' — ' +
        response.getContentText().slice(0, 300));
    }
  }

  return null;
}

// Convertit les données brutes Postmaster Tools en un score 0-100 et un
// résumé lisible. Pondération volontairement simple et transparente :
// réputation domaine (40%), plaintes spam des destinataires (30%),
// authentification SPF/DKIM/DMARC (20%), erreurs de livraison (10%).
function computePostmasterScore_(stats) {
  if (!stats) return null;

  const reputationMap = { HIGH: 100, MEDIUM: 70, LOW: 35, BAD: 5 };
  const domainScore = reputationMap[stats.domainReputation] !== undefined ?
    reputationMap[stats.domainReputation] : null;

  // userReportedSpamRatio : au-delà de 0.3% (0.003), Google considère déjà
  // ça comme un signal négatif sérieux pour la réputation d'envoi.
  const spamRatio = typeof stats.userReportedSpamRatio === 'number' ? stats.userReportedSpamRatio : null;
  const spamScore = spamRatio === null ? null : Math.max(0, 100 - (spamRatio / 0.003) * 100);

  const authRatios = [stats.spfSuccessRatio, stats.dkimSuccessRatio, stats.dmarcSuccessRatio]
    .filter(function (v) { return typeof v === 'number'; });
  const authScore = authRatios.length ?
    (authRatios.reduce(function (a, b) { return a + b; }, 0) / authRatios.length) * 100 : null;

  const deliveryErrorRatio = (stats.deliveryErrors || [])
    .reduce(function (sum, e) { return sum + (Number(e.errorRatio) || 0); }, 0);
  const deliveryScore = Math.max(0, 100 - deliveryErrorRatio * 100 * 5);

  const parts = [
    { value: domainScore, weight: 0.4 },
    { value: spamScore, weight: 0.3 },
    { value: authScore, weight: 0.2 },
    { value: deliveryScore, weight: 0.1 }
  ].filter(function (p) { return p.value !== null; });

  if (!parts.length) return null;

  const totalWeight = parts.reduce(function (sum, p) { return sum + p.weight; }, 0);
  const score = parts.reduce(function (sum, p) { return sum + p.value * p.weight; }, 0) / totalWeight;

  return {
    score: Math.round(score),
    date: stats._dateUsed,
    domainReputation: stats.domainReputation || 'inconnue',
    spamRatioPct: spamRatio === null ? null : Math.round(spamRatio * 10000) / 100,
    authPct: authScore === null ? null : Math.round(authScore),
    deliveryErrorPct: Math.round(deliveryErrorRatio * 10000) / 100
  };
}

// Calculé une fois par jour (depuis le rapport quotidien) : ajuste
// DAILY_LIMIT / MAX_SENDS_PER_RUN à la hausse ou à la baisse selon le score
// de réputation réel, par rapport aux valeurs "normales" de référence
// (DAILY_LIMIT_BASE / MAX_SENDS_PER_RUN_BASE, jamais modifiées
// automatiquement — c'est le plafond vers lequel on remonte si tout va bien).
function applyPostmasterAdjustment_(scoreInfo) {
  if (!getBoolSetting_('POSTMASTER_AUTO_ADJUST')) return null;
  if (!scoreInfo) return null;

  const base = getNumberSetting_('DAILY_LIMIT_BASE', getNumberSetting_('DAILY_LIMIT', 50));
  const baseRun = getNumberSetting_('MAX_SENDS_PER_RUN_BASE', getNumberSetting_('MAX_SENDS_PER_RUN', 5));

  let ratio;
  if (scoreInfo.score >= 80) ratio = 1;
  else if (scoreInfo.score >= 50) ratio = 0.5;
  else ratio = 0.25;

  const newLimit = Math.max(1, Math.round(base * ratio));
  const newRun = Math.max(1, Math.round(baseRun * ratio));

  const changed = newLimit !== getNumberSetting_('DAILY_LIMIT', base) ||
    newRun !== getNumberSetting_('MAX_SENDS_PER_RUN', baseRun);

  setSetting_('DAILY_LIMIT', String(newLimit));
  setSetting_('MAX_SENDS_PER_RUN', String(newRun));

  if (changed) {
    logJournal_('Postmaster', 'Volume ajusté',
      'Score ' + scoreInfo.score + '/100 → DAILY_LIMIT=' + newLimit + ', MAX_SENDS_PER_RUN=' + newRun +
      ' (base ' + base + '/' + baseRun + ')');
  }

  return { ratio: ratio, newLimit: newLimit, newRun: newRun };
}

// Lecture Postmaster visible (24/10/2026) : une fois par jour, depuis le passage horaire,
// on lit le score et on l'écrit dans Journal script + Réglages (POSTMASTER_DERNIER_SCORE).
// RÈGLE : un manque de données (ou une erreur de lecture) n'a JAMAIS d'effet sur les
// envois : ni pause, ni baisse du volume. Seul un vrai score peut ajuster le rythme.
function surveillerPostmaster_() {
  const props = PropertiesService.getScriptProperties();
  const todayKey = Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'yyyy-MM-dd');
  const hour = Number(Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'H'));
  // Un essai par jour, après 10h (les données Postmaster du jour précédent sont alors publiées).
  if (hour < 10 || props.getProperty('POSTMASTER_VU_' + todayKey)) return;

  const stats = fetchPostmasterTrafficStats_();
  const score = computePostmasterScore_(stats);
  if (!score) {
    // On retentera au prochain passage horaire, sans rien modifier.
    const essais = Number(props.getProperty('POSTMASTER_ESSAIS_' + todayKey) || 0) + 1;
    props.setProperty('POSTMASTER_ESSAIS_' + todayKey, String(essais));
    if (essais >= 3) props.setProperty('POSTMASTER_VU_' + todayKey, 'sans données');
    setSetting_('POSTMASTER_DERNIER_SCORE', 'aucune donnée (essai du ' + todayKey + ') — sans effet sur les envois');
    logJournal_('Postmaster', 'ℹ️ aucune donnée', 'essai ' + essais + '/3 — envois inchangés');
    return;
  }

  props.setProperty('POSTMASTER_VU_' + todayKey, String(score.score));
  setSetting_('POSTMASTER_DERNIER_SCORE', score.score + '/100 au ' + score.date +
    ' (réputation ' + score.domainReputation + ', spam ' + score.spamRatioPct + ' %)');
  logJournal_('Postmaster', '✅ score lu', score.score + '/100 — ' + score.domainReputation);
  applyPostmasterAdjustment_(score);
}

function extractEmail_(value) {
  const match = String(value || '')
    .toLowerCase()
    .match(
      /<([^>]+)>|([^\s<>]+@[^\s<>]+)/
    );

  return match
    ? String(match[1] || match[2])
        .replace(/[>,;]$/, '')
    : '';
}

function addDays_(date, days) {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}

function daysBetween_(from, to) {
  return Math.floor(
    (to.getTime() - from.getTime()) / 86400000
  );
}

// Remplace la question finale de la réponse licencing par la proposition
// WhatsApp validée par Etienne le 17/10/2026. Si aucune question n'est
// trouvée, la phrase est ajoutée juste avant la formule de politesse.
const LICENSING_LINK_ = 'https://corentinvoice.live/#/licensing';
// 16/11/2026 (décision d'Etienne) : dans les réponses licencing on envoie le LIEN de la page
// licensing (qui redirige elle-même vers WhatsApp), pas le lien WhatsApp direct.
// 02/12/2026 (Etienne) : deux liens dans les réponses licensing : un appel gratuit sans engagement
// (Calendly) en premier, puis la page licensing. Pas de détail des conditions dans le mail.
const CALENDLY_LINK_ = 'https://calendly.com/partnership-voiceover-corentin-cugnet/30min';
// Liens cliquables (texte court, pas d'adresse longue dans le mail) : format [texte](adresse).
const CONDITIONS_LINK_ = 'https://www.calameo.com/read/00346633852a97091832a';
const LICENSING_CTA_ = 'The easiest way to start is a friendly, no-obligation chat. Feel free to [book a free 30-minute call](' + CALENDLY_LINK_ + ') whenever it suits you, I\'d be happy to talk it through.\n\n' +
  'And if you\'d like to take a look first, you\'ll find an overview of the offer [on my licensing page](' + LICENSING_LINK_ + ').';
// 18/11/2026 (décision d'Etienne) : plus JAMAIS de lien ni de phrase WhatsApp dans les mails.
// Seule la page licensing est partagée (elle redirige elle-même vers le contact).
// Le nom de la constante est conservé pour les appels existants.
const WHATSAPP_CTA_ = LICENSING_CTA_;

// Retire d'un texte tout paragraphe qui parle de WhatsApp ou contient un lien wa.me
// (filet de sécurité : l'IA ou un ancien modèle pourrait encore l'écrire).
function stripWhatsApp_(text) {
  const paragraphs = String(text || '').split(/\n{2,}/);
  const kept = paragraphs.filter(function (p) {
    return !/whats\s?app|wa\.me|wa\.link/i.test(p);
  });
  return kept.join('\n\n');
}

// Corrige les brouillons Gmail déjà créés qui contiennent l'ancienne phrase WhatsApp :
// elle est remplacée par le lien de la page licensing. 10 brouillons max par passage.
function corrigerBrouillonsWhatsApp_() {
  let threads;
  try {
    threads = GmailApp.search('in:drafts (wa.me OR WhatsApp)', 0, 10);
  } catch (e) {
    logJournal_('Brouillons', 'Recherche brouillons WhatsApp impossible', safeError_(e));
    return 0;
  }
  if (!threads.length) return 0;

  const ids = {};
  threads.forEach(function (t) {
    t.getMessages().forEach(function (m) { if (m.isDraft()) ids[m.getId()] = true; });
  });

  let corriges = 0;
  GmailApp.getDrafts().forEach(function (draft) {
    if (corriges >= 10) return;
    const message = draft.getMessage();
    if (!ids[message.getId()]) return;

    const plain = String(message.getPlainBody() || '');
    if (!/whats\s?app|wa\.me/i.test(plain)) return;

    // On garde seulement le texte écrit par le moteur (avant la citation « On ... wrote: »).
    const own = plain.split(/\n+On .{5,120} wrote:/)[0].trim();
    let nouveau = stripWhatsApp_(own);
    if (nouveau.indexOf(LICENSING_LINK_) === -1) {
      const paragraphs = nouveau.split(/\n{2,}/);
      const dernier = paragraphs[paragraphs.length - 1] || '';
      const closing = /^(best|kind regards|regards|cheers)/i.test(dernier.trim());
      const base = closing ? paragraphs.slice(0, -1) : paragraphs;
      nouveau = base.concat([LICENSING_CTA_, LICENCING_SIGNATURE_]).join('\n\n');
    }
    nouveau = normalizeSignoff_(stripEmoji_(nouveau));

    try {
      draft.update(message.getTo(), message.getSubject(), plainBody_(nouveau), initialMailOptions_(nouveau));
      corriges++;
    } catch (e) {
      logJournal_('Brouillons', 'Correction WhatsApp impossible', message.getSubject() + ' : ' + safeError_(e));
    }
  });

  if (corriges) logJournal_('Brouillons', 'Brouillons corrigés (WhatsApp remplacé par la page licensing)', String(corriges));
  return corriges;
}

// Détecte une possibilité de collaboration / partenariat (mots relevés dans
// les propositions reçues : licence, royalties, exclusivité, studio, pilote,
// attribution, process de partenariat, offre, commission...). Analyse du 17/10/2026.
function isPartnershipText_(text) {
  return /licen[cs]|royalt|usage-based|exclusiv|minimum guarantee|revenue share|one-time|commission|payment|pricing|commercial|partnership|partner|collab|pilot|proposal|offer|framework|enterprise|attribution|sales team|contract/i
    .test(String(text || ''));
}

// 16/11/2026 (décision d'Etienne, « go » palier 1) : réponses automatiques
// limitées aux cas simples et sans risque. Tout le reste reste en brouillon
// « À valider manuellement ». Interrupteur : REPLY_AUTO_TIER1 (Réglages).
//  - H : refus poli / limite technique / pas maintenant (sauf demande de ne
//    plus être contacté ou menace : alors aucune réponse automatique).
//  - G : simple intérêt licensing, sans terme contractuel ni chiffre, ni
//    dans leur message ni dans la réponse (lien de la page licensing).
// Jamais : intégration confirmée (flux partenaire), ID de voix (palier 2),
// confiance < 0.85, révision humaine demandée.
function isTier1AutoReply_(result, classification, replyText, body) {
  // 18/11/2026 (décision d'Etienne : « tout automatiser à 100 % ») : mode COMPLET.
  // Toutes les catégories A-J partent seules, SAUF les cas où le prompt exige
  // une validation humaine (contrat, exclusivité, montant, pourcentage, NDA,
  // juridique...) ou une confiance < 0.75 : ceux-là restent en brouillon.
  const full = getBoolSetting_('REPLY_AUTO_FULL');
  if (!full && !getBoolSetting_('REPLY_AUTO_TIER1')) return false;
  if (!body) return false;
  // 18/11/2026 : page licensing pas prête → pas d’envoi automatique avec son lien.
  if (body.indexOf(LICENSING_LINK_) !== -1 && !getBoolSetting_('LICENSING_PAGE_READY')) return false;
  // 02/12/2026 : les réponses licensing (liens page / Calendly) restent en brouillon tant que
  // LICENSING_AUTO_SEND n'est pas TRUE (même en mode REPLY_AUTO_FULL).
  if ((body.indexOf(LICENSING_LINK_) !== -1 || body.indexOf(CALENDLY_LINK_) !== -1 ||
       body.indexOf(CONDITIONS_LINK_) !== -1) &&
      !getBoolSetting_('LICENSING_AUTO_SEND')) return false;
  if (result.human_review_required) return false;
  if (!full && result.integration_confirmed) return false;

  const confidence = Number(result.confidence);
  if (!isFinite(confidence) || confidence < (full ? 0.75 : 0.85)) return false;

  if (!full) {
    const cls = String(classification || '').trim().toUpperCase().charAt(0);
    if (cls !== 'H' && cls !== 'G') return false;
  }

  const sensible = full
    ? /contract|agreement|exclusiv|percent|\d\s?%|\$|€|\bnda\b|buyout|perpetual|intellectual|ownership|indemn|terminat|legal|lawyer|attorney|minimum|guarantee/i
    : /contract|agreement|exclusiv|royalt|percent|\d\s?%|\$|€|eur\b|usd\b|\bnda\b|buyout|perpetual|intellectual|ownership|indemn|terminat|legal|lawyer|attorney|minimum|guarantee|\bfee\b|pricing|price|payment|revenue|commission|invoice|budget/i;
  const stop = /unsubscribe|do not contact|don'?t contact|stop (emailing|contacting|writing)|remove (me|us)|take me off|spam|ne plus (me )?contacter|cease/i;
  const texte = String(replyText || '');

  if (stop.test(texte)) return false;
  if (full) {
    // 07/12/2026 (Etienne : licensing autonome) : en mode complet, le filtre porte sur NOTRE
    // réponse (aucun montant ni terme contractuel), pas sur les mots du SaaS. Seuls les
    // sujets de négociation lourds côté SaaS (NDA, rachat, propriété, pourcentage proposé,
    // exclusivité demandée, avocat) restent en brouillon. Le tarif custom rate validé
    // (0,20 $ / 1 000 crédits) et « non-exclusive » sont autorisés dans notre réponse.
    const dur = /\bnda\b|buy-?out|perpetual|intellectual|ownership|indemn|lawyer|attorney|legal (counsel|team|department|action)|exclusive (right|licen[cs]e|deal|agreement)|exclusivity (deal|right|period|clause)|redline|\d\s?%|\bpercent|revenue[- ]share|minimum guarantee/i;
    const bodyVerifie = String(body)
      .replace(/\$0\.20 per 1,000 credits/gi, '')
      .replace(/non-exclusive/gi, '');
    if (dur.test(texte) || sensible.test(bodyVerifie)) return false;
  } else if (sensible.test(texte) || sensible.test(body)) {
    return false;
  }
  if (texte.length > (full ? 3000 : 1500)) return false;

  return true;
}

// Compte des réponses automatiques du jour (plafond REPLY_AUTO_MAX_PER_DAY).
function autoReplyCountKey_() {
  return 'AUTO_REPLIES_' + Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyyMMdd');
}

// Message de politesse pur (remerciement, "you're welcome", "let us know"...)
// sans question ni demande d'information : l'IA n'y répond pas.
function isPoliteClosing_(text) {
  const t = String(text || '').trim();

  if (!t || t.length > 350) return false;
  if (t.indexOf('?') !== -1) return false;

  // Si le message parle d'une info utile (ID, application, produit...), on répond.
  if (/\b(id|app|application|product|produit|need|require|provide|send|what|which|how|tool|platform|voice)\b/i.test(t)) {
    return false;
  }

  return /\b(thank|thanks|appreciate|welcome|have a (nice|great)|best regards|noted|shared (them|this|it)|reach out|let (you|us) know|looking forward|glad|cheers)\b/i.test(t);
}

// Signature complète validée le 17/10/2026 (sans photo pour l'instant).
// 24/10/2026 : le corps ne se termine que par « Best, ». La signature (Corentin
// Cugnet, French voice-over, site, Instagram) est ajoutée automatiquement par
// formatBodyHtml_ (buildSignatureHtml_) : l'écrire aussi ici la dupliquerait.
const LICENCING_SIGNATURE_ = 'Best,';

// Ramène la formule de politesse finale d'une réponse à « Best, » seul (retire
// le « Corentin » écrit par l'IA), pour que la signature automatique ne se
// répète pas juste en dessous.
function normalizeSignoff_(text) {
  const paragraphs = String(text).trim().split(/\n{2,}/);

  for (let i = paragraphs.length - 1; i >= 0; i--) {
    if (/^(best|kind regards|regards|cheers)\b/i.test(paragraphs[i].trim())) {
      return paragraphs.slice(0, i).concat(['Best,']).join('\n\n');
    }
  }

  return paragraphs.join('\n\n') + '\n\nBest,';
}

// TEST (18/10/2026) : envoie UNE réponse licencing (Voice-Swap) à l'adresse
// de test d'Etienne, pour valider le rendu avant tout envoi à un prospect.
function testerReponseLicencing() {
  const to = 'etiennecugnetpro@gmail.com';
  const body = [
    'Hi there,',
    '',
    'Thanks a lot for getting back to me!',
    '',
    "I'm definitely interested in exploring a native integration with Voice-Swap. That sounds like a great opportunity.",
    '',
    'The quickest way to go through the details (studio session or existing voice, commercial structure, exclusivity) is to talk directly on WhatsApp.',
    '',
    WHATSAPP_CTA_,
    '',
    'Looking forward to it.',
    '',
    LICENCING_SIGNATURE_
  ].join('\n');

  waitForSendSlot_();
  GmailApp.sendEmail(to, '[TEST] Re: Question concerning my voice on your platform', body, {
    htmlBody: asciiSafeHtml_(stripEmoji_(formatBodyHtml_(body))),
    name: CONFIG.SENDER_NAME
  });
  SpreadsheetApp.getActive().toast('Mail de test envoyé à ' + to, 'Test licencing', 8);
}


// Retire les emojis des mails licencing : certains (🙂, drapeaux, etc.)
// s'affichent en caractères cassés (�) chez le destinataire.
function stripEmoji_(text) {
  // 02/12/2026 : les liens [texte](adresse) sont CONSERVÉS (liens cliquables dans la version HTML) ;
  // la version texte brut les aplatit avec plainBody_().
  return String(text || '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ');
}
// Version texte brut d'un corps de mail : « [texte](adresse) » devient « texte (adresse) ».
function plainBody_(text) {
  return String(text || '').replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1 ($2)');
}
// 07/12/2026 : nettoyage automatique des réponses licensing de l'IA avant ajout des liens :
// plus de « agreement / contract » (on écrit « licence »), plus de phrases de clôture en double
// (le moteur ajoute lui-même l'invitation à l'appel), prénom ou « équipe » dans la salutation.
function nettoyerReponseLicensing_(body, contactName, saas) {
  const paragraphs = String(body || '').trim().split(/\n{2,}/);
  const coupe = /talk (it|this) through|looking forward to it|(simplest|easiest) way (forward|to start)[^.!?]*|all the details are here|happy to (discuss|chat)[^.!?]*call|best next step[^.!?]*|(brief|quick|short) (conversation|call|chat)[^.!?]*/i;
  const out = [];
  paragraphs.forEach(function (para, idx) {
    if (idx === 0 && /^(hey|hi|hello)[,!.]?\s*$/i.test(para.trim())) {
      const first = String(contactName || '').trim().split(/\s+/)[0];
      const okName = /^[A-Za-zÀ-ÿ'-]{2,}$/.test(first) && !/support|team|sales|info|hello|contact|help|admin/i.test(first);
      out.push('Hi ' + (okName ? first : (String(saas || '').trim() || 'there') + ' team') + ',');
      return;
    }
    if (/^best[,.!]?$/i.test(para.trim())) { out.push(para); return; }
    let sentences = para.split(/(?<=[.!?*])\s+/).filter(function (x) { return !coupe.test(x); });
    let t = sentences.join(' ').trim();
    if (!t) return;
    if ((t.match(/\*\*/g) || []).length % 2 === 1) t = t.replace(/\*\*/g, '');
    out.push(t);
  });
  return out.join('\n\n')
    .replace(/\bno contract\b/gi, 'no paperwork')
    .replace(/\b(custom |written )?licen[cs]ing (agreement|contract)s?\b/gi, function (m, a) { return (a || '') + 'licence'; })
    .replace(/\b(agreement|contract)s?\b/gi, 'licence');
}

function applyWhatsAppCta_(text, contexte) {
  const paragraphs = String(text).trim().split(/\n{2,}/);

  // Ce qui précède la formule de politesse (la signature est remplacée).
  let signoff = -1;
  for (let i = paragraphs.length - 1; i >= 0; i--) {
    if (/^(best|kind regards|regards|cheers)/i.test(paragraphs[i].trim())) {
      signoff = i;
      break;
    }
  }

  const base = (signoff >= 0 ? paragraphs.slice(0, signoff) : paragraphs.slice())
    .filter(function (p) { return !/whats\s?app|wa\.me|wa\.link/i.test(p); });

  // 18/11/2026 : seul le lien de la page licensing est partagé (plus de WhatsApp).
  const cta = LICENSING_CTA_;

  let replaced = false;
  for (let i = base.length - 1; i >= 0; i--) {
    if (/\?\**\s*$/.test(base[i].trim())) {
      base[i] = cta;
      replaced = true;
      break;
    }
  }

  if (!replaced) base.push(cta);

  return base.concat([LICENCING_SIGNATURE_]).join('\n\n');
}

function safeError_(error) {
  return String(
    error && error.message
      ? error.message
      : error
  ).slice(0, 500);
}

// Onglet "Licencings" : recense toute proposition de partenariat commercial
// (catégorie G — licensing / royalties / contrat) remontée par l'agent de
// réponse IA, pour qu'Etienne ait une vue d'ensemble sans aller chercher
// chaque fil dans Gmail. Nommé "Licencings" (et non "Partenariat") pour ne
// pas le confondre avec les onglets "Partenaires" / "Partenaires actifs"
// (SaaS qui ont déjà la voix dans leur catalogue) — ici ce sont des
// discussions de licensing/royalties, pas des intégrations déjà en place.
// Créé automatiquement au premier appel s'il n'existe pas encore (demandé
// le 16/10/2026, renommé le même jour).
function logPartnershipProposal_(fields) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName('Licencings');

  if (!sheet) {
    sheet = ss.insertSheet('Licencings');
    sheet.getRange(1, 1, 1, 5).setValues([[
      'Nom du SaaS', 'Lien site web', 'Proposition', 'Lien du mail', 'Brouillon de réponse'
    ]]);
    sheet.setFrozenRows(1);
  }

  sheet.appendRow([
    fields.nom || '',
    fields.site || '',
    fields.proposition || '',
    fields.lienMail || '',
    fields.brouillon || ''
  ]);
}

function getUiSafely_() {
  try {
    return SpreadsheetApp.getUi();
  } catch (error) {
    return null;
  }
}

function notify_(message) {
  console.log(message);

  const ui = getUiSafely_();

  if (ui) {
    try {
      ui.alert(message);
    } catch (error) {
      console.log(
        'Confirmation disponible dans le journal : ' +
        message
      );
    }
  }
}

// =================================================================
// MOTEUR « OPPORTUNITÉS » — SYSTÈME PARALLÈLE, INDÉPENDANT DU MOTEUR
// SAAS PRINCIPAL CI-DESSUS.
//
// Différences volontaires avec le moteur SaaS :
//  - Cible des ACHETEURS de voix (agences, créateurs, marques), pas des
//    plateformes à intégrer.
//  - Aucune découverte automatique ici : les prospects viennent du prompt
//    ChatGPT « Opportunités » et sont collés à la main dans l'onglet
//    « Prospection Opportunités ».
//  - Son propre interrupteur (AUTO_SEND_OPP), ses propres déclencheurs
//    (OPP_MACHINE_HANDLERS), ses propres modèles de message. Activer,
//    désactiver, ou traiter ce moteur n'a AUCUN effet sur le moteur SaaS,
//    et inversement — ils peuvent tourner en même temps ou séparément.
//  - Ne touche jamais à l'onglet « Prospection » ni à ses colonnes.
// =================================================================

const OPP_CONFIG = Object.freeze({
  SPREADSHEET_ID: CONFIG.SPREADSHEET_ID,
  SHEET_NAME: 'Prospection Opportunités',
  HEADER_ROW: 1,
  FIRST_DATA_ROW: 2
});

const OPP_MACHINE_HANDLERS = ['processOpportunitesMachine'];

DEFAULT_SETTINGS.push(
  ['AUTO_SEND_OPP', 'FALSE',
    'Moteur OPPORTUNITÉS (indépendant du moteur SaaS). TRUE = les lignes « À contacter » avec e-mail + observation sont mises en file et envoyées automatiquement. FALSE = validation manuelle via le menu.'],
  ['DAILY_LIMIT_OPP', '5', 'Opportunités : nombre maximum de premiers e-mails par jour.'],
  ['MAX_SENDS_PER_RUN_OPP', '5', 'Opportunités : premiers e-mails envoyés au maximum par passage horaire automatique.'],
  ['MIN_SCORE_OPP', '3', 'Opportunités : priorité minimum (1-5) pour une mise en file automatique.'],
  ['FOLLOWUP_2_ENABLED_OPP', 'FALSE', 'Opportunités : TRUE = envoie une 2e relance (J+{RELANCE_OPP_J2}).'],
  ['RELANCE_OPP_J1', '4', 'Opportunités : jours avant la relance 1.'],
  ['RELANCE_OPP_J2', '9', 'Opportunités : jours avant la relance 2 (si activée).'],
  ['SUBJECT_OPP', 'Quick question about your voiceovers',
    'Opportunités : objet du premier e-mail.'],
  ['TPL_OPP_INITIAL',
    [
      'Hi {NOM},',
      '',
      "I'm Corentin Cugnet, a French voice-over artist — my voice has already " +
      'been used across 10,000+ projects (HOLY, Hearthstone, VISION) and is ' +
      'available in 15+ languages through ElevenLabs.',
      '',
      'I noticed {OBSERVATION} — do you work with voiceovers on those ' +
      'projects? Would licensing an AI voice be useful for you?',
      '',
      'You can check it out here: {URL}',
      '',
      'Let me know what you think 🙂',
      '',
      '{OPTOUT}',
      '',
      'Best,',
      'Corentin Cugnet',
      'Corentin AI Voice',
      '{URL}'
    ].join('\n'),
    'Opportunités : premier message. Variables : {NOM} {OBSERVATION} {VOICE_ID} {URL} {OPTOUT}.'],
  ['FU1_OPP',
    [
      'Hi {NOM},',
      '',
      'Just following up — curious whether voiceovers are something you look ' +
      'for on these projects. Happy to share samples if useful: {URL}',
      '',
      'Best,',
      'Corentin Cugnet',
      'Corentin AI Voice'
    ].join('\n'),
    'Opportunités : relance 1.'],
  ['FU2_OPP',
    [
      'Hi {NOM},',
      '',
      "Last follow-up from me — if this isn't relevant right now, no worries " +
      'at all. {URL}',
      '',
      'Best,',
      'Corentin Cugnet',
      'Corentin AI Voice'
    ].join('\n'),
    'Opportunités : relance 2 (si activée).']
);

// ---------------------------------------------------------------
// LECTURE / ÉCRITURE DE L'ONGLET « PROSPECTION OPPORTUNITÉS »
// ---------------------------------------------------------------

function getContextOpp_() {
  const sheet = SpreadsheetApp
    .openById(OPP_CONFIG.SPREADSHEET_ID)
    .getSheetByName(OPP_CONFIG.SHEET_NAME);

  if (!sheet) {
    throw new Error('Onglet « Prospection Opportunités » introuvable.');
  }

  const lastColumn = sheet.getLastColumn();
  const headers = sheet
    .getRange(OPP_CONFIG.HEADER_ROW, 1, 1, lastColumn)
    .getDisplayValues()[0];

  const map = {};
  headers.forEach(function (header, index) {
    if (header) map[header] = index + 1;
  });

  const rowCount = Math.max(0, sheet.getLastRow() - OPP_CONFIG.FIRST_DATA_ROW + 1);

  const values = rowCount
    ? sheet.getRange(OPP_CONFIG.FIRST_DATA_ROW, 1, rowCount, lastColumn).getValues()
    : [];

  const rows = values.map(function (line) {
    const object = {};
    headers.forEach(function (header, index) {
      if (header) object[header] = line[index];
    });
    return object;
  });

  return { sheet: sheet, headers: headers, map: map, rows: rows };
}

function writeFieldsOpp_(context, row, fields) {
  Object.keys(fields).forEach(function (header) {
    const column = context.map[header];

    if (!column) {
      throw new Error('Colonne manquante (Opportunités) : ' + header);
    }

    const cell = context.sheet.getRange(row, column);

    if (
      [
        'État envoi', 'Date 1er contact', 'Relance 1 envoyée',
        'Relance 2 envoyée', 'ID conversation', 'Erreur envoi', 'Statut'
      ].indexOf(header) !== -1
    ) {
      cell.clearDataValidations();
    }

    cell.setValue(fields[header]);

    const index = row - OPP_CONFIG.FIRST_DATA_ROW;
    if (index >= 0 && context.rows[index]) {
      context.rows[index][header] = fields[header];
    }
  });
}

function assertRequiredHeadersOpp_() {
  const context = getContextOpp_();

  [
    'Nom', 'Famille (catégorie)', 'Site', 'Email public', 'Nom contact',
    'Observation personnalisée', 'Priorité (1-5)', 'Statut', 'Date 1er contact',
    'Réponse reçue (résumé)', 'Notes / prochaine action', 'Envoyer', 'À relancer',
    'Message de contact', 'État envoi', 'ID conversation', 'Relance 1 envoyée',
    'Relance 2 envoyée', 'Prochaine relance', 'Erreur envoi'
  ].forEach(function (header) {
    if (!context.map[header]) {
      throw new Error('Colonne manquante (Opportunités) : ' + header);
    }
  });
}

// ---------------------------------------------------------------
// MESSAGES
// ---------------------------------------------------------------

function fillTemplateOpp_(template, row) {
  const nom = String(row['Nom contact'] || row['Nom'] || 'there').trim();
  const observation = String(row['Observation personnalisée'] || '').trim();

  return String(template)
    .replace(/\{NOM\}/g, nom)
    .replace(/\{OBSERVATION\}/g, observation)
    .replace(/\{VOICE_ID\}/g, VOICE_ID)
    .replace(/\{URL\}/g, CONFIG.SAMPLES_URL)
    .replace(/\{OPTOUT\}/g, getSetting_('OPTOUT_LINE'));
}

function buildInitialDraftOpp_(row) {
  const subject = fillTemplateOpp_(getSetting_('SUBJECT_OPP'), row);
  const body = fillTemplateOpp_(getSetting_('TPL_OPP_INITIAL'), row);

  return 'Subject: ' + subject + '\n\n' + body;
}

function followUp1Opp_(row) {
  return fillTemplateOpp_(getSetting_('FU1_OPP'), row);
}

function followUp2Opp_(row) {
  return fillTemplateOpp_(getSetting_('FU2_OPP'), row);
}

// ---------------------------------------------------------------
// MENU ET ACTIVATION (indépendants du moteur SaaS)
// ---------------------------------------------------------------

function installTriggersOpp_() {
  removeMachineTriggersOpp_();

  ScriptApp.newTrigger('processOpportunitesMachine')
    .timeBased()
    .everyHours(1)
    .create();
}

function removeMachineTriggersOpp_() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (OPP_MACHINE_HANDLERS.indexOf(trigger.getHandlerFunction()) !== -1) {
      ScriptApp.deleteTrigger(trigger);
    }
  });
}

function setupOpportunitesMachine() {
  assertSenderAlias_();
  setupSettingsSheet();
  assertRequiredHeadersOpp_();
  installTriggersOpp_();

  notify_(
    'Moteur Opportunités activé (indépendant du moteur SaaS) : traitement ' +
    'chaque heure. Envoi automatique : ' +
    (getBoolSetting_('AUTO_SEND_OPP') ? 'OUI' : 'NON — validation manuelle ' +
      'via « Mettre en file les « À contacter » (Opportunités) ».') +
    ' Limite : ' + getNumberSetting_('DAILY_LIMIT_OPP', 5) +
    ' premiers e-mails par jour.'
  );
}

function disableOpportunitesMachine() {
  removeMachineTriggersOpp_();
  notify_(
    'Moteur Opportunités désactivé. Le moteur SaaS principal n’est pas ' +
    'affecté et continue selon son propre réglage.'
  );
}

// Coche « Envoyer » sur les lignes « À contacter » avec e-mail valide,
// une observation personnalisée renseignée, et une priorité suffisante.
function queueOppValidRows() {
  const ui = getUiSafely_();

  assertRequiredHeadersOpp_();

  const context = getContextOpp_();
  const minScore = getNumberSetting_('MIN_SCORE_OPP', 3);
  const candidates = [];

  context.rows.forEach(function (row, index) {
    if (
      row['Nom'] &&
      !row['Date 1er contact'] &&
      row['Envoyer'] !== true &&
      String(row['Statut']).trim() === 'À contacter' &&
      isValidEmail_(String(row['Email public'] || '').trim()) &&
      String(row['Observation personnalisée'] || '').trim() &&
      Number(row['Priorité (1-5)'] || 0) >= minScore
    ) {
      candidates.push(index);
    }
  });

  if (!candidates.length) {
    notify_(
      'Aucune ligne « À contacter » (Opportunités) avec e-mail valide, ' +
      'observation personnalisée et priorité ≥ ' + minScore + '.'
    );
    return;
  }

  if (ui) {
    const answer = ui.alert(
      'Mettre en file (Opportunités)',
      candidates.length + ' ligne(s) seront cochées « Envoyer ». Continuer ?',
      ui.ButtonSet.YES_NO
    );

    if (answer !== ui.Button.YES) return;
  }

  candidates.forEach(function (index) {
    writeFieldsOpp_(context, OPP_CONFIG.FIRST_DATA_ROW + index, { 'Envoyer': true });
  });

  notify_(candidates.length + ' ligne(s) mises en file (Opportunités).');
}

function sendTestEmailOpp() {
  assertSenderAlias_();

  const recipient = Session.getEffectiveUser().getEmail();

  if (!isValidEmail_(recipient)) {
    throw new Error("Impossible d'identifier votre adresse Google pour le test.");
  }

  const draft = parseDraft_(
    buildInitialDraftOpp_({
      'Nom': 'Test Agence',
      'Nom contact': 'Alex',
      'Observation personnalisée': 'you produce UGC ads for several DTC brands'
    })
  );

  GmailApp.sendEmail(
    recipient,
    '[TEST OPPORTUNITÉS] ' + draft.subject,
    draft.body,
    initialMailOptions_(draft.body)
  );

  notify_('Test (Opportunités) envoyé à ' + recipient + '.');
}

// ---------------------------------------------------------------
// TRAITEMENT (ENVOI, RÉPONSES, REBONDS, RELANCES) — Opportunités
// ---------------------------------------------------------------

function processOpportunitesMachine() {
  runMachineOpp_(false);
}

function processOpportunitesMachineNow() {
  runMachineOpp_(true);
}

function runMachineOpp_(force) {
  const lock = LockService.getScriptLock();

  if (!lock.tryLock(30000)) return;

  try {
    assertSenderAlias_();
    assertRequiredHeadersOpp_();

    const context = getContextOpp_();

    detectRepliesOpp_(context);
    detectBouncesOpp_(context);

    if (getBoolSetting_('AUTO_SEND_OPP')) {
      queueEligibleRowsOpp_(context);
    }

    if (getBoolSetting_('MASTER_PAUSE')) {
      // Pause globale (23/10/2026, correctif) : le moteur OPPORTUNITÉS envoyait
      // des premiers mails et des relances réelles (GmailApp.sendEmail) sans
      // jamais vérifier MASTER_PAUSE, contrairement au moteur SaaS
      // (runMachineBody_, voir plus haut) — alors que Réglages et CLAUDE.md
      // sont explicites : MASTER_PAUSE = TRUE doit bloquer AUCUN envoi, ni
      // premier mail ni relance, quoi qu'il arrive. Repéré le 23/10 : des
      // mails Opportunités (premier contact + relance) étaient réellement
      // partis pendant que MASTER_PAUSE était à TRUE depuis le 20/10. Les
      // réponses, rebonds et la mise en file (ci-dessus) restent traités
      // même en pause : aucun envoi, donc sans danger.
      return;
    }

    if (force || inSendWindow_()) {
      processFollowUpsOpp_(context);
      processInitialQueueOpp_(context, getNumberSetting_('MAX_SENDS_PER_RUN_OPP', 5));
    }
  } finally {
    lock.releaseLock();
  }
}

function queueEligibleRowsOpp_(context) {
  const minScore = getNumberSetting_('MIN_SCORE_OPP', 3);

  context.rows.forEach(function (row, index) {
    if (!row['Nom'] || row['Date 1er contact']) return;
    if (String(row['Statut']).trim() !== 'À contacter') return;
    if (!isValidEmail_(String(row['Email public'] || '').trim())) return;
    if (!String(row['Observation personnalisée'] || '').trim()) return;
    if (Number(row['Priorité (1-5)'] || 0) < minScore) return;
    if (row['Envoyer'] === true) return;

    writeFieldsOpp_(context, OPP_CONFIG.FIRST_DATA_ROW + index, { 'Envoyer': true });
  });
}

function duplicateReasonOpp_(context, index, email) {
  const row = context.rows[index];
  const address = String(email || '').trim().toLowerCase();
  const domain = emailDomain_(address);
  const isFree = FREE_MAIL_DOMAINS.indexOf(domain) !== -1;
  const siteHost = hostOf_(row['Site']);
  const name = normalizeName_(row['Nom']);

  for (let i = 0; i < context.rows.length; i++) {
    if (i === index) continue;

    const other = context.rows[i];
    if (!other['Nom'] || !other['Date 1er contact']) continue;

    const otherEmail = String(other['Email public'] || '').trim().toLowerCase();
    const label = String(other['Nom']);

    if (otherEmail && otherEmail === address) return 'même adresse que ' + label;
    if (!isFree && domain && emailDomain_(otherEmail) === domain) {
      return 'même domaine e-mail que ' + label;
    }
    if (siteHost && hostOf_(other['Site']) === siteHost) return 'même site que ' + label;
    if (name && normalizeName_(label) === name) return 'même nom que ' + label;
  }

  // Sécurité commune : ne jamais ré-envoyer à une adresse déjà contactée par
  // Gmail, même si c'est le moteur SaaS (ou un envoi manuel) qui l'a fait.
  try {
    const query = 'in:sent (to:' + address + (isFree || !domain ? '' : ' OR to:' + domain) + ')';

    if (GmailApp.search(query, 0, 1).length) {
      return 'déjà un e-mail envoyé à cette adresse ou ce domaine (Gmail)';
    }
  } catch (error) {
    console.log('Contrôle Gmail impossible (Opportunités) : ' + safeError_(error));
  }

  return '';
}

function processInitialQueueOpp_(context, cap) {
  let remaining = Math.max(
    0,
    getNumberSetting_('DAILY_LIMIT_OPP', 5) - countInitialSendsTodayOpp_(context)
  );

  if (cap !== undefined) remaining = Math.min(remaining, cap);

  if (!remaining) return;

  for (let i = 0; i < context.rows.length && remaining > 0; i++) {
    const row = context.rows[i];

    if (row['Envoyer'] !== true || row['Date 1er contact']) continue;

    const sheetRow = OPP_CONFIG.FIRST_DATA_ROW + i;
    const recipient = String(row['Email public'] || '').trim();

    let rawDraft = String(row['Message de contact'] || '').trim();

    if (!rawDraft) {
      rawDraft = buildInitialDraftOpp_(row);
      writeFieldsOpp_(context, sheetRow, { 'Message de contact': rawDraft });
    }

    const draft = parseDraft_(rawDraft);

    if (!isValidEmail_(recipient)) {
      writeFieldsOpp_(context, sheetRow, {
        'Envoyer': false,
        'État envoi': 'Adresse invalide',
        'Erreur envoi': 'Aucune adresse email exploitable'
      });
      continue;
    }

    if (!draft.subject || !draft.body) {
      writeFieldsOpp_(context, sheetRow, {
        'Envoyer': false,
        'État envoi': 'Bloqué',
        'Erreur envoi': 'Objet ou message manquant'
      });
      continue;
    }

    const duplicate = duplicateReasonOpp_(context, i, recipient);

    if (duplicate) {
      // Même garde-fou que processInitialQueue_ (20/10/2026) : relit la vraie
      // valeur de "Date 1er contact" dans la feuille (pas l'instantané en
      // mémoire) pour ne jamais rebasculer en "Doublon" une ligne qu'une
      // exécution qui se chevauche aurait, entre-temps, réellement envoyée.
      const dateContactReelle = context.sheet
        .getRange(sheetRow, context.map['Date 1er contact'])
        .getValue();

      if (dateContactReelle) {
        continue;
      }

      writeFieldsOpp_(context, sheetRow, {
        'Envoyer': false,
        'À relancer': false,
        'Statut': 'Doublon',
        'État envoi': 'Doublon — non envoyé',
        'Erreur envoi': 'Déjà contacté : ' + duplicate
      });
      continue;
    }

    let sent = false;

    try {
      const options = initialMailOptions_(draft.body);

      writeFieldsOpp_(context, sheetRow, { 'Envoyer': false });
      SpreadsheetApp.flush();

      const refusOpp = controleAvantEnvoi_(recipient, 'Opportunité', true);
      if (refusOpp) throw new Error(refusOpp);

      waitForSendSlot_();

      GmailApp.sendEmail(recipient, draft.subject, draft.body, options);
      sent = true;
      journaliserEnvoi_('Opportunité', '', recipient, '');

      const now = new Date();

      const thread = findSentThread_(recipient, draft.subject);

      writeFieldsOpp_(context, sheetRow, {
        'Envoyer': false,
        'À relancer': true,
        'Statut': 'Contacté',
        'Date 1er contact': now,
        'Prochaine relance': addDays_(now, getNumberSetting_('RELANCE_OPP_J1', 4)),
        'État envoi': 'Envoyé',
        'ID conversation': thread ? thread.getId() : '',
        'Erreur envoi': ''
      });

      remaining--;
    } catch (error) {
      writeFieldsOpp_(context, sheetRow, {
        'Envoyer': false,
        'À relancer': false,
        'État envoi': sent
          ? 'Envoyé — suivi à vérifier'
          : 'Erreur — vérifier Gmail avant nouvel essai',
        'Erreur envoi': safeError_(error)
      });
    }
  }
}

function countInitialSendsTodayOpp_(context) {
  const today = Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'yyyy-MM-dd');

  return context.rows.filter(function (row) {
    const sentAt = toDate_(row['Date 1er contact']);
    return sentAt && Utilities.formatDate(sentAt, CONFIG.TIME_ZONE, 'yyyy-MM-dd') === today;
  }).length;
}

function detectRepliesOpp_(context) {
  for (let i = 0; i < context.rows.length; i++) {
    const row = context.rows[i];

    if (!row['ID conversation'] || row['Réponse reçue (résumé)']) continue;

    const thread = getThreadSafely_(row['ID conversation']);

    if (!thread) continue;

    // Même correctif que detectReplies_ (27/10/2026) : une erreur Gmail ici
    // (ex. quota "Trop d'appels...") ne doit jamais remonter et annuler tout
    // le passage Opportunités, y compris l'envoi plus bas dans ce même passage.
    let hasReply;
    try {
      hasReply = hasExternalReply_(thread);
    } catch (error) {
      logJournal_('réponses', '❌ détection réponse (Opportunités)', safeError_(error));
      if (isGmailQuotaError_(error)) {
        gererErreurQuotaGmail_(error);
        break;
      }
      continue;
    }

    if (!hasReply) continue;

    writeFieldsOpp_(context, OPP_CONFIG.FIRST_DATA_ROW + i, {
      'À relancer': false,
      'Statut': 'Réponse reçue',
      'Réponse reçue (résumé)': 'Réponse détectée le ' +
        Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'yyyy-MM-dd') +
        ' — à lire dans Gmail et classer manuellement.',
      'État envoi': 'Réponse reçue',
      'Prochaine relance': ''
    });
  }
}

function detectBouncesOpp_(context) {
  let threads = [];

  try {
    threads = GmailApp.search('from:(mailer-daemon OR postmaster) newer_than:3d', 0, 30);
  } catch (error) {
    console.log('Recherche de rebonds impossible (Opportunités) : ' + safeError_(error));
    return;
  }

  if (!threads.length) return;

  const bodies = [];

  threads.forEach(function (thread) {
    thread.getMessages().forEach(function (message) {
      bodies.push(String(message.getPlainBody() || '').toLowerCase());
    });
  });

  context.rows.forEach(function (row, index) {
    const email = String(row['Email public'] || '').trim().toLowerCase();

    if (
      !row['Date 1er contact'] ||
      !isValidEmail_(email) ||
      row['État envoi'] === 'Rebond' ||
      row['Réponse reçue (résumé)']
    ) {
      return;
    }

    const bounced = bodies.some(function (body) { return body.indexOf(email) !== -1; });
    if (!bounced) return;

    writeFieldsOpp_(context, OPP_CONFIG.FIRST_DATA_ROW + index, {
      'À relancer': false,
      'Statut': 'Refus / pas pertinent',
      'État envoi': 'Rebond',
      'Prochaine relance': '',
      'Erreur envoi': 'Rebond détecté le ' +
        Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'yyyy-MM-dd')
    });
  });
}

function processFollowUpsOpp_(context) {
  const now = new Date();

  // Même plafond + espacement réel que processFollowUps_ (moteur SaaS) :
  // sans ça, plusieurs lignes Opportunités franchissant leur seuil le même
  // jour pouvaient partir d'un coup, sans aucune pause. Ce garde-fou
  // manquait ici — repéré le 16/10 (le moteur SaaS l'avait déjà depuis le
  // 12/10).
  let remaining = getNumberSetting_('MAX_FOLLOWUPS_PER_RUN', 10);

  for (let i = 0; i < context.rows.length && remaining > 0; i++) {
    const row = context.rows[i];

    if (
      row['À relancer'] !== true ||
      !row['Date 1er contact'] ||
      row['Réponse reçue (résumé)']
    ) {
      continue;
    }

    const sheetRow = OPP_CONFIG.FIRST_DATA_ROW + i;
    const recipient = String(row['Email public'] || '').trim();
    const sentAt = new Date(row['Date 1er contact']);
    const age = daysBetween_(sentAt, now);

    // Relance seulement si due (même principe que processFollowUps_, moteur
    // SaaS) : pas la peine de résoudre le fil Gmail (ni de bloquer la ligne)
    // pour une relance qui n'a pas encore atteint son délai.
    const due2 = getBoolSetting_('FOLLOWUP_2_ENABLED_OPP') &&
      age >= getNumberSetting_('RELANCE_OPP_J2', 9) && !row['Relance 2 envoyée'];
    const due1 = age >= getNumberSetting_('RELANCE_OPP_J1', 4) && !row['Relance 1 envoyée'];
    if (!due2 && !due1) continue;

    const thread = getThreadSafely_(row['ID conversation']);

    // 26/10/2026 : même correctif que processFollowUps_ (moteur SaaS, voir
    // plus haut) — sans ce garde-fou, une ligne due dont le fil Gmail est
    // introuvable (ID enregistré mais introuvable côté Gmail) relance
    // indéfiniment à chaque passage horaire : sendFollowUp_ rejette l'envoi
    // (« Conversation introuvable »), mais 'À relancer' restait TRUE, donc
    // la ligne était retentée toutes les heures, pour rien, depuis son
    // premier contact. Repéré ce passage : Wizz, Parallel Studio, Wonder
    // Seconds, Blackmeal (tous premier contact du 20/10) bloqués ainsi
    // depuis plusieurs jours.
    if (!thread) {
      writeFieldsOpp_(context, sheetRow, {
        'À relancer': false,
        'État envoi': 'Relance impossible — fil Gmail introuvable',
        'Erreur envoi': 'Conversation introuvable : relance bloquée (à traiter à la main si besoin).'
      });
      continue;
    }

    try {
      if (
        getBoolSetting_('FOLLOWUP_2_ENABLED_OPP') &&
        age >= getNumberSetting_('RELANCE_OPP_J2', 9) &&
        !row['Relance 2 envoyée']
      ) {
        waitForSendSlot_();

        sendFollowUp_(thread, recipient, followUp2Opp_(row));

        writeFieldsOpp_(context, sheetRow, {
          'À relancer': false,
          'Relance 2 envoyée': new Date(),
          'Prochaine relance': '',
          'État envoi': 'Cycle terminé — attente de réponse',
          'Erreur envoi': ''
        });

        remaining--;
      } else if (
        age >= getNumberSetting_('RELANCE_OPP_J1', 4) &&
        !row['Relance 1 envoyée']
      ) {
        waitForSendSlot_();

        sendFollowUp_(thread, recipient, followUp1Opp_(row));

        const followUp2On = getBoolSetting_('FOLLOWUP_2_ENABLED_OPP');

        writeFieldsOpp_(context, sheetRow, {
          'À relancer': followUp2On,
          'Relance 1 envoyée': new Date(),
          'Prochaine relance': followUp2On
            ? addDays_(sentAt, getNumberSetting_('RELANCE_OPP_J2', 9))
            : '',
          'État envoi': followUp2On ? 'Relance 1 envoyée' : 'Cycle terminé — attente de réponse',
          'Erreur envoi': ''
        });

        remaining--;
      }
    } catch (error) {
      logJournal_('relance', '❌ ' + String(row['Nom'] || ''), safeError_(error));
      writeFieldsOpp_(context, sheetRow, {
        'État envoi': 'Erreur relance',
        'Erreur envoi': safeError_(error)
      });
    }
  }
}

// =================================================================
// MOTEUR DE RÉPONSE AUTOMATIQUE (IA) — SaaS uniquement
// =================================================================
// Répond automatiquement aux prospects SaaS dont le statut est
// "Réponse reçue" (détecté par detectReplies_ ci-dessus).
//
// INDÉPENDANT DE MASTER_PAUSE : MASTER_PAUSE bloque les PREMIERS
// mails et les relances à froid (risque = contacter quelqu'un qui
// n'a rien demandé). Ici, on répond à quelqu'un qui a DÉJÀ répondu :
// risque différent, interrupteur dédié = REPLY_AGENT_ENABLED.
//
// Déroulé (déclencheur toutes les 10 min, processReplyAgentMachine) :
//  1. processReplyAgentQueue_ : pour chaque ligne "Réponse reçue" pas
//     encore vue par l'IA (colonne "Statut réponse IA" vide), lit le
//     dernier message du prospect dans le fil Gmail, appelle Claude
//     (modèle REPLY_AGENT_MODEL, ex. Haiku) avec le prompt complet
//     (réglage REPLY_AGENT_PROMPT, catégories A-J ; catégorie G =
//     partenariat commercial, reste toujours dans le mail, ne redirige
//     plus vers WhatsApp), qui renvoie classification + brouillon
//     + confiance + "révision humaine requise".
//       - Cas sûr (pas de clause sensible, confiance >= 0.75, PAS
//         catégorie G) : "Statut réponse IA" = "Programmée", heure
//         d'envoi = maintenant + délai naturel aléatoire proposé par
//         l'IA (ou réglage par défaut).
//       - Cas sensible (contrat/exclusivité/royalties précises/NDA/etc.,
//         confiance < 0.75, OU catégorie G) : "Statut réponse IA" = "À
//         valider manuellement", brouillon écrit dans le Sheet, fil Gmail
//         marqué Important + Suivi si catégorie G, AUCUN envoi auto.
//  2. processScheduledReplies_ : envoie (dans le MÊME fil Gmail, comme
//     une vraie relance) les réponses "Programmée" dont l'heure est passée.

const REPLY_AGENT_HANDLERS = ['processReplyAgentMachine'];

// 28/10/2026 (correctif autonome, pilote prospection) : identifiant de la
// cadence voulue pour le déclencheur processReplyAgentMachine. Change ce
// numéro si la cadence doit encore changer un jour : checkTriggers_ (watchdog)
// réinstalle alors le déclencheur une seule fois, sans intervention manuelle.
const REPLY_AGENT_CADENCE_VERSION_ = 'v2-30min-7h21h-20261028';

function getReplyAgentPrompt_() {
  const prompt = getSetting_('REPLY_AGENT_PROMPT');

  if (!prompt) {
    throw new Error(
      'Réglage REPLY_AGENT_PROMPT manquant dans l’onglet Réglages.'
    );
  }

  return prompt;
}

// Dernier message du fil qui ne vient PAS de nous (donc : le prospect).
function getLastExternalReply_(thread) {
  const own = getOwnAddresses_();

  const messages = thread.getMessages();

  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    const from = extractEmail_(message.getFrom());

    if (
      from &&
      own.indexOf(from) === -1 &&
      !/mailer-daemon|postmaster/.test(from) &&
      !message.isDraft() &&
      !isAutoResponderMessage_(message)
    ) {
      return {
        id: message.getId(),
        name: String(message.getFrom() || '').replace(/<.*>/, '').trim() || from,
        text: String(message.getPlainBody() || '').trim().slice(0, 6000),
        date: message.getDate()
      };
    }
  }

  return null;
}

// Appelle Claude (Haiku par défaut) avec le prompt système complet du
// réglage REPLY_AGENT_PROMPT (catégories A-J ; catégorie G = partenariat
// commercial, reste dans le mail, plus de lien WhatsApp) + le dernier
// message du prospect. Renvoie l'objet JSON décrit dans "OUTPUT FORMAT
// FOR AUTOMATION" de ce prompt.
function askReplyAgent_(apiKey, payload) {
  const system = getReplyAgentPrompt_() +
    '\n\n==================================================\n' +
    'MODE AUTOMATISATION\n' +
    '==================================================\n' +
    'Réponds UNIQUEMENT avec l’objet JSON décrit dans OUTPUT FORMAT FOR ' +
    'AUTOMATION ci-dessus, sans texte autour, sans balises markdown. ' +
    '"reply_body" doit être le corps complet du mail (sans ligne ' +
    '"Subject:"), prêt à être envoyé tel quel, en texte brut (pas de HTML). ' +
    'RÈGLE LICENSING (décision d\'Etienne du 15/11/2026) : quand le SaaS répond ' +
    'qu\'il ne peut pas ajouter ou utiliser les voix ElevenLabs externes (refus ' +
    'poli, "pas supporté", "pas pour le moment", catégories H2/H3) ET qu\'il a ' +
    'une bibliothèque de voix à lui ou une offre de voix, le brouillon de ' +
    'réponse doit : (1) remercier en une phrase pour la clarification, ' +
    '(2) contenir EXACTEMENT cette phrase : "If ElevenLabs voices aren\'t an ' +
    'option for you, I\'m also open to a licensing contract.", (3) finir par ' +
    'cette question en gras (**...**) : "**Would a licensing agreement for my ' +
    'voice be something you could consider?**", puis "Best,". Ne PAS ajouter ' +
    'cette phrase si le SaaS demande de ne plus le contacter, refuse ' +
    'fermement (H1), n\'a aucune bibliothèque de voix (modèles ouverts ' +
    'seulement) ou a déjà parlé de licence dans la conversation : dans ces ' +
    'cas, garde une clôture polie et courte. ' +
    'MODÈLE DE LICENCE (décision d\'Etienne du 18/11/2026, REMPLACE tout ce que ' +
    'dit le prompt ci-dessus sur « un paiement pour l\'intégration plus une ' +
    'commission ») : quand on te demande comment fonctionne le licensing, dis ' +
    'seulement que le licensing est possible et que tout le détail est sur la ' +
    'page https://corentinvoice.live/#/licensing. N\'écris AUCUNE durée, AUCUNE ' +
    'exclusivité ni non-exclusivité, AUCUN mode de paiement, AUCUN montant : ' +
    'tout est sur la page licensing. N\'écris JAMAIS « commission », ' +
    '« royalties » ni « revenue share » comme offre. Si le SaaS parle de ' +
    'royalties, de pourcentage, d\'exclusivité, de durée ou d\'un montant : réponds ' +
    'avec le STYLE LICENSING et la FICHE CONDITIONS (human_review_required ' +
    'seulement dans les cas listés plus bas). ' +
    'STYLE LICENSING (décision d\'Etienne du 02/12/2026, PRIORITAIRE) : quand le SaaS ' +
    'montre un intérêt pour une licence, pose une question sur le licensing, les prix ou les ' +
    'conditions, ou a un petit budget : réponse COURTE (3 à 4 phrases maximum), chaleureuse, ' +
    'sans aucun détail de conditions (ni prix, ni durée, ni exclusivité, ni pourcentage). ' +
    'Dis que la licence est possible et peut être faite SUR MESURE pour leur plateforme et leur ' +
    'situation (y compris pour une petite structure), et propose une courte discussion gratuite ' +
    'sans engagement pour parler de leur projet. TON (décision d\'Etienne du 07/12/2026) : naturel et chaleureux, comme un vrai message écrit à la main (« Thank you so much for your message », « I\'d be delighted to… », « I\'d be happy to talk it through ») ; mets en **gras** une ou deux phrases clés (ex. **delighted to tailor it to your platform**) et en __souligné__ une courte phrase d\'invitation ; JAMAIS de gras sur l\'appel à réserver (le moteur l\'ajoute en lien discret). N\'écris AUCUN lien et AUCUNE question finale : ' +
    'le moteur ajoute automatiquement le lien pour réserver un appel et le lien vers la page ' +
    'licensing. Si le SaaS demande des chiffres ou des conditions précises, dis que tu préfères ' +
    'adapter l\'accord à chaque plateforme et que le plus simple est d\'en discuter ensemble ' +
    '(human_review_required reste false). ' +
    'FICHE CONDITIONS ET QUESTIONS TECHNIQUES LICENSING (décision d\'Etienne du 02/12/2026, ' +
    'REMPLACE les interdictions précédentes uniquement pour les questions explicites) : ' +
    '(1) Si le SaaS pose une question technique ou de conditions sur la licence (durée, exclusivité, ' +
    'session d\'enregistrement, entraînement IA, usages autorisés ou interdits, droits des utilisateurs ' +
    'finaux, résiliation, droit applicable, crédit de la voix), réponds en 1 à 3 phrases courtes ' +
    'UNIQUEMENT à partir des faits validés suivants : licence NON exclusive et mondiale, limitée à un ' +
    'produit SaaS nommé et à un seul modèle de voix autorisé ; l\'entraînement d\'un modèle de voix IA ' +
    'est inclus ; aucune commission ni royalties récurrentes dans le cadre convenu ; une session studio ' +
    'professionnelle de 2 heures maximum est incluse, à partir de scripts fournis par le SaaS ; ' +
    'paiement unique, droits activés après paiement complet ; deux formules : 2 ans (renouvellement ' +
    'nécessaire pour continuer à générer de la voix) ou à vie ; les utilisateurs finaux peuvent utiliser ' +
    'commercialement les contenus générés mais n\'obtiennent aucun droit sur la voix ni sur le modèle ; ' +
    'usages interdits : fraude, usurpation, deepfakes politiques, biométrie, contenus illégaux ; la voix ' +
    'doit être créditée « Corentin – Young & Dynamic » ; droit français. N\'écris AUCUN montant ni ' +
    'pourcentage dans le mail. Si la question n\'est pas couverte par ces faits, dis que le point peut ' +
    'être vu pendant l\'appel. ' +
    '(2) Si le SaaS demande les conditions, le contrat, les tarifs ou « comment ça marche », écris dans ' +
    'reply_body la phrase « You can find the licensing conditions {{CONDITIONS}}. » : le moteur ' +
    'remplace {{CONDITIONS}} par un lien cliquable vers la fiche des conditions ; n\'écris jamais ' +
    'l\'adresse toi-même. N\'écris cette phrase que si les conditions sont demandées. ' +
    '(3) Toute demande de modification du contrat, de signature, de négociation de prix, d\'exclusivité, ' +
    'de pourcentage ou de clause juridique : human_review_required à true (brouillon à valider). ' +
    'DEUX FORMULES À BIEN DISTINGUER (décision d\'Etienne du 02/12/2026, PRIORITAIRE) : ' +
    'OPTION 1 = intégration par l\'API ElevenLabs avec le Voice ID (' + VOICE_ID_CORENTIN + ') : AUCUN contrat ' +
    'ni licence n\'est nécessaire, le SaaS peut ajouter la voix tout de suite, et il paie seulement ses frais ' +
    'd\'usage à ElevenLabs sur son propre forfait. OPTION 2 = licence sur mesure (voix enregistrée en studio, ' +
    'accord écrit) pour ceux qui veulent un cadre contractuel, une voix dédiée ou une couverture écrite pour leurs ' +
    'clients. Quand un SaaS demande les conditions de licence, un contrat, ou si l\'usage commercial est couvert ' +
    'pour les clients de sa plateforme ALORS QU\'IL PEUT utiliser un Voice ID ElevenLabs : commence par dire que ' +
    'l\'option 1 ne demande aucun contrat (donne le Voice ID), que la facturation se fait chez ElevenLabs sur son ' +
    'forfait et que l\'usage commercial relève des conditions d\'ElevenLabs (ne promets JAMAIS toi-même que tout ' +
    'est autorisé, et renvoie-le vers ses conditions ElevenLabs pour les détails), puis propose en une phrase la ' +
    'licence sur mesure (option 2) s\'il préfère un accord écrit. Ne propose PAS la licence en premier à un SaaS qui ' +
    'peut simplement ajouter le Voice ID. Si le SaaS demande le lien de la fiche de la voix dans la Voice Library ' +
    'ElevenLabs, écris exactement [LIEN VOICE LIBRARY] à la place du lien (ne l\'invente jamais) et mets ' +
    'human_review_required à true. Si le SaaS refuse ou ne peut pas utiliser les voix ElevenLabs externes, la RÈGLE ' +
    'LICENSING et le STYLE LICENSING ci-dessus s\'appliquent comme avant. ' +
    'human_review_required = true UNIQUEMENT pour : négociation de prix, pourcentage ou partage de revenus proposé par le SaaS, demande de modification du contrat ou de signature, exclusivité demandée par le SaaS, propriété intellectuelle / rachat / droits perpétuels, NDA, clause juridique, demande du lien Voice Library, menace ou message ambigu. ' +
    'Ajoute aussi un champ booléen "integration_confirmed" : true UNIQUEMENT ' +
    'si ce message précis confirme que la voix a été ajoutée/intégrée/mise ' +
    'en ligne chez eux (ex: "it\'s live", "we added it", "done, it\'s up", ' +
    '"c\'est intégré/ajouté"), OU s\'il explique que la voix est DÉJÀ ' +
    'utilisable chez eux avec le Voice ID ElevenLabs (ex: "ElevenLabs voices ' +
    'already work on our platform, paste the voice ID", "you can already use ' +
    'it", "any voice reference works"). Décision d\'Etienne du 10/11/2026 : ' +
    'une réponse qui dit que la voix marche déjà vaut partenaire actif. ' +
    'false dans tous les autres cas (question, demande d\'info, discussion ' +
    'en cours, refus, "pas encore supporté", etc.).';

  const user =
    'SaaS : ' + payload.saas + '\n' +
    'Interlocuteur : ' + (payload.contact || 'inconnu') + '\n\n' +
    'Dernier message reçu du prospect :\n' + payload.replyText;

  const response = UrlFetchApp.fetch(CONFIG.API_URL, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': CONFIG.API_VERSION
    },
    payload: JSON.stringify({
      model: getSetting_('REPLY_AGENT_MODEL') || 'claude-haiku-4-5-20251001',
      max_tokens: 1500,
      system: system,
      messages: [{ role: 'user', content: user }]
    }),
    muteHttpExceptions: true
  });

  const code = response.getResponseCode();
  const data = JSON.parse(response.getContentText());

  if (code !== 200) {
    throw new Error(
      'API Claude ' + code + ' : ' +
      String(data && data.error && data.error.message || 'erreur')
    );
  }

  const text = (data.content || [])
    .filter(function (block) { return block.type === 'text'; })
    .map(function (block) { return block.text; })
    .join('\n');

  const match = text.match(/\{[\s\S]*\}/);

  if (!match) {
    throw new Error(
      'Réponse IA non exploitable (pas de JSON) : ' + text.slice(0, 200)
    );
  }

  return JSON.parse(match[0]);
}

// Classe + rédige une réponse pour chaque NOUVEAU message du prospect pas
// encore traité par l'IA (pas seulement le tout premier — une réponse qui
// confirme ensuite "la voix est en ligne" est aussi traitée), et programme
// son envoi (ou la met "à valider"). Suit l'ID du dernier message vu par
// fil (colonne "Dernier message IA (ID)") pour ne jamais retraiter deux
// fois le même message, même après plusieurs échanges dans le même fil.
function processReplyAgentQueue_(context) {
  if (!getBoolSetting_('REPLY_AGENT_ENABLED')) return;

  const apiKey = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  if (!apiKey) return;

  // Réponses reçues avant cette date : Etienne les a déjà traitées à la
  // main avant l'activation de l'agent, donc on ne les touche jamais,
  // ni maintenant ni plus tard. Seule la DATE DE LA RÉPONSE compte : un
  // vieux fil qui reçoit une NOUVELLE réponse après ce seuil est bien
  // traité normalement.
  const ignoreBefore = toDate_(getSetting_('REPLY_AGENT_IGNORE_BEFORE'));

  // 26/10/2026 (correctif autonome) : cette boucle appelle Gmail (lecture du
  // fil) pour quasiment CHAQUE ligne de Prospection (960+ aujourd'hui, en
  // croissance de 50/jour). Avant ce correctif, elle parcourait TOUTES les
  // lignes à chaque passage de 10 min (déclencheur processReplyAgentMachine),
  // sans aucune limite de temps. Avec la croissance de la liste, un passage a
  // fini par prendre presque les 10 minutes entières, laissant trop peu de
  // fenêtre pour que le passage horaire principal (runMachine_, tryLock 30s)
  // et le watchdog (tryLock 10s) obtiennent jamais le verrou de script —
  // d'où le blocage observé le 26/10 à partir de 15h (voir Journal script :
  // "verrou occupé" en continu, 0 premier mail envoyé pendant des heures en
  // pleine plage d'envoi). Le correctif borne chaque passage à un budget de
  // temps et REPREND au prochain passage là où il s'est arrêté (rotation),
  // pour garantir que toutes les lignes sont vues au fil des passages sans
  // jamais monopoliser le verrou. Aucune autre logique n'est modifiée.
  const REPLY_AGENT_TIME_BUDGET_MS = 4 * 60 * 1000;
  const replyAgentStartedAt = Date.now();
  const totalRows = context.rows.length;
  const rotationProps = PropertiesService.getScriptProperties();
  let rotationStart = Number(rotationProps.getProperty('REPLY_AGENT_ROTATION_INDEX') || 0);
  if (!isFinite(rotationStart) || rotationStart < 0 || rotationStart >= totalRows) rotationStart = 0;

  let replyAgentRowsChecked = 0;
  let replyAgentStoppedEarly = false;
  let i = rotationStart;
  // 08/11/2026 : seules les conversations avec un message de prospect sont relues.
  const conversationsActives = conversationsAvecReponse_();

  for (let seen = 0; seen < totalRows; seen++, i = (i + 1) % totalRows) {
    if (Date.now() - replyAgentStartedAt > REPLY_AGENT_TIME_BUDGET_MS) {
      replyAgentStoppedEarly = true;
      break;
    }

    replyAgentRowsChecked++;
    const row = context.rows[i];

    if (!row['ID conversation']) continue;
    if (conversationsActives && !conversationsActives[String(row['ID conversation'])]) continue;

    // 20/10 : conversation clôturée à la main (« Clôturée… ») : aucune réponse automatique.
    if (/clôturée/i.test(String(row['Statut réponse IA'] || ''))) continue;

    const sheetRow = CONFIG.FIRST_DATA_ROW + i;
    let thread = getThreadSafely_(row['ID conversation']);

    // Repli (20/10/2026) : si l'identifiant de conversation est introuvable
    // (fil ouvert depuis une ancienne boîte), on retrouve le fil par l'adresse
    // du prospect dans la boîte d'envoi, puis on enregistre le bon identifiant.
    if (!thread) {
      const found = findThreadByEmail_(row['Email public']);
      if (found) {
        thread = found;
        writeFields_(context, sheetRow, { 'ID conversation': found.getId() });
        logJournal_('réponses', 'ℹ️ fil retrouvé', String(row['Nom du SaaS'] || '') + ' : identifiant de conversation corrigé');
      }
    }

    if (!thread) continue;

    const reply = getLastExternalReply_(thread);
    if (!reply || !reply.text) continue;

    if (ignoreBefore && reply.date && reply.date.getTime() < ignoreBefore.getTime()) {
      continue;
    }

    // Déjà traité : le dernier message externe du fil est celui qu'on a
    // déjà classé lors d'un passage précédent.
    // 07/12/2026 : retraitement ponctuel (REPLY_REPROCESS_EMAILS) avec les nouveaux templates
    // licensing : anciens brouillons du fil supprimés, compteur remis à zéro, une seule fois.
    let retraiter = false;
    const reprocKey = 'REPROCESSED_' + String(reply.id || '');
    const reprocList = String(getSetting_('REPLY_REPROCESS_EMAILS') || '').toLowerCase()
      .split(/[,;\s]+/).filter(function (x) { return x; });
    const emailLow = String(row['Email public'] || '').toLowerCase();
    if (reprocList.length && !PropertiesService.getScriptProperties().getProperty(reprocKey) &&
        reprocList.some(function (x) { return emailLow.indexOf(x) !== -1; })) {
      try {
        thread.getMessages().forEach(function (m) { if (m.isDraft()) m.moveToTrash(); });
        PropertiesService.getScriptProperties().setProperty('AI_REPLIES_' + String(row['ID conversation']), '0');
        PropertiesService.getScriptProperties().setProperty(reprocKey, '1');
        retraiter = true;
        logJournal_('réponses', '♻️ retraitement', String(row['Nom du SaaS'] || '') + ' : anciens brouillons supprimés, réponse régénérée');
      } catch (e) {
        logJournal_('réponses', '⚠️ retraitement impossible', String(row['Nom du SaaS'] || '') + ' : ' + safeError_(e));
      }
    }

    // 07/12/2026 : joker « * » = réponse déjà rédigée à la main (par Claude) et programmée,
    // le moteur ne génère pas de seconde réponse IA. Il est remplacé par l'ID réel après l'envoi.
    if (String(row['Dernier message IA (ID)'] || '').trim() === '*') {
      continue;
    }

    if (!retraiter && String(row['Dernier message IA (ID)'] || '') === String(reply.id || '')) {
      continue;
    }

    // Garde-fous anti-boucle (17/10/2026) : l'IA ne répond pas à l'infini.
    // 1) Pas plus de MAX_AI_REPLIES_PER_CONV réponses IA par conversation
    //    (2 par défaut) — au-delà, Etienne reprend la main à la main.
    // 2) Pas de réponse aux simples messages de politesse ("thanks", "you're
    //    welcome"...) qui n'apportent rien (ni question, ni information).
    const convKey = 'AI_REPLIES_' + String(row['ID conversation']);
    const sentSoFar = Number(PropertiesService.getScriptProperties().getProperty(convKey) || 0);
    // 23/10 : une seule réponse automatique par SaaS et par cycle. Tout nouveau message
    // du même SaaS passe en « À valider » : Etienne relit avant tout nouvel envoi.
    const maxPerConv = getNumberSetting_('MAX_AI_REPLIES_PER_CONV', 1);

    if (sentSoFar >= maxPerConv) {
      writeFields_(context, sheetRow, {
        'Dernier message IA (ID)': String(reply.id || ''),
        'Statut réponse IA': 'À valider manuellement : nouveau message du SaaS après notre réponse'
      });
      continue;
    }

    if (isPoliteClosing_(reply.text)) {
      writeFields_(context, sheetRow, {
        'Dernier message IA (ID)': String(reply.id || ''),
        'Statut réponse IA': 'Aucune réponse : simple message de politesse'
      });
      continue;
    }

    let result;

    try {
      result = askReplyAgent_(apiKey, {
        saas: String(row['Nom du SaaS'] || ''),
        contact: reply.name,
        replyText: reply.text
      });
    } catch (error) {
      writeFields_(context, sheetRow, {
        'Statut réponse IA': 'Erreur IA : ' + safeError_(error)
      });
      continue;
    }

    let body = String(result.reply_body || '').trim()
      .replace(/\{\{CONDITIONS\}\}/g, '[here](' + CONDITIONS_LINK_ + ')');
    const integrationConfirmed = !!result.integration_confirmed;

    const confirmationFields = integrationConfirmed
      ? {
          'Voix ajoutée (confirmée)': true,
          'Statut prospection': 'Voix intégrée ✅'
        }
      : {};

    // Catégorie G (partenariat commercial / licensing / royalties) :
    // on ne laisse JAMAIS l'IA gérer ça seule. Le fil Gmail est marqué
    // Important + Suivi (étoile) pour qu'Etienne le voie immédiatement,
    // et needsHuman (plus bas) force systématiquement le passage en
    // validation manuelle, quels que soient AUTO_SEND / la confiance.
    const classification = String(result.classification || '').trim().toUpperCase();
    // Filet de sécurité (18/10/2026) : si l'IA classe mal le mail (J, C...),
    // on détecte quand même les sujets licensing dans le message reçu ou
    // dans la réponse, pour que le WhatsApp et la signature soient ajoutés.
    
    // 18/11/2026 : les réponses simples (A ID de voix, E langues, F technique,
    // I statut de la voix) ne reçoivent plus la demande WhatsApp / lien licensing
    // juste parce que le message du SaaS contient « partner », « offer »... :
    // elles gardent leur propre question de fin (« confirm once it's live »).
    const simpleCategory = 'AEFI'.indexOf(classification.charAt(0)) !== -1 &&
      !/^(AMBIGUOUS|J)/.test(classification) &&
      classification.indexOf('COMMERCIAL_PARTNERSHIP') === -1;
    const isCommercialPartnership =
      classification === 'G' ||
      classification.indexOf('COMMERCIAL_PARTNERSHIP') !== -1 ||
      (!simpleCategory && (
        isPartnershipText_(reply.text) ||
        isPartnershipText_(result.reply_body)));

    // Licensing (G) : la dernière question de l'IA est remplacée par une
    // phrase en gras proposant de discuter sur WhatsApp (lien direct).
    if (isCommercialPartnership && body) {
      body = nettoyerReponseLicensing_(body, reply.name, String(row['Nom du SaaS'] || ''));
      body = stripEmoji_(applyWhatsAppCta_(body, reply.text));
    }
    // Quelle que soit la catégorie : plus aucune mention WhatsApp (18/11/2026).
    if (body) body = stripWhatsApp_(body);

    // Signature automatique : le brouillon se termine par « Best, » seul, la
    // signature complète est ajoutée sous le texte (pas de « Corentin » en double).
    if (body) body = normalizeSignoff_(body);

    if (isCommercialPartnership) {
      try {
        thread.markImportant();
        // GmailThread n'a pas de star() : seul un MESSAGE peut être étoilé.
        // On étoile le dernier message du fil (celui du prospect), ce qui
        // suffit pour que Gmail affiche l'étoile sur le fil dans la liste.
        const lastMessage = reply && reply.id ? thread.getMessages().slice(-1)[0] : null;
        if (lastMessage) {
          lastMessage.star();
        }
      } catch (flagError) {
        logJournal_('ReplyAgent', 'Erreur marquage Important/Suivi', String(row['Nom du SaaS'] || '') +
          ' : ' + safeError_(flagError));
      }
    }

    // 25/11/2026 (Etienne) : le programme licensing démarre en janvier. On garde
    // la trace (étoile Gmail + onglet Licencings), mais on ne répond pas.
    if (getBoolSetting_('LICENSING_PAUSE') &&
        (isCommercialPartnership || (body && /licens/i.test(body)))) {
      try {
        logPartnershipProposal_({
          nom: String(row['Nom du SaaS'] || ''),
          site: String(row['Site'] || ''),
          proposition: String(result.recipient_intent || '').trim(),
          lienMail: 'https://mail.google.com/mail/u/0/#all/' + thread.getId(),
          brouillon: ''
        });
      } catch (logError) {
        logJournal_('ReplyAgent', 'Erreur log onglet Licencings', String(row['Nom du SaaS'] || '') +
          ' : ' + safeError_(logError));
      }
      logJournal_('ReplyAgent', '📦 licensing stocké, pas de réponse (pause jusqu’en janvier)',
        String(row['Nom du SaaS'] || '') + ' : ' + classification);
      writeFields_(context, sheetRow, Object.assign({
        'Classification réponse IA': String(result.classification || ''),
        'Brouillon réponse IA': '',
        'Statut réponse IA': 'Licensing stocké — pas de réponse (programme janvier)',
        'Envoi réponse prévu': '',
        'Dernier message IA (ID)': String(reply.id || ''),
        'Notes / prochaine action': 'Licensing en pause jusqu’au lancement du programme (janvier) : https://mail.google.com/mail/u/0/#all/' + thread.getId()
      }, confirmationFields));
      continue;
    }

    if (!body) {
      // Filet anti-blocage (20/10/2026) : une réponse vide de l'IA est un
      // aléa du modèle, pas une décision définitive. Si on marque tout de
      // suite « Dernier message IA (ID) », la conversation est considérée
      // comme traitée pour toujours (ligne 5361) et ne sera plus jamais
      // retentée, même si le prospect n'a pas eu de réponse. On retente
      // donc automatiquement au prochain passage, jusqu'à 3 fois, avant
      // d'abandonner et de demander une intervention manuelle.
      const emptyRetryKey = 'EMPTY_RETRY_' + String(row['ID conversation']) + '_' + String(reply.id || '');
      const emptyRetries = Number(PropertiesService.getScriptProperties().getProperty(emptyRetryKey) || 0) + 1;
      const maxEmptyRetries = 3;
      PropertiesService.getScriptProperties().setProperty(emptyRetryKey, String(emptyRetries));

      const giveUp = emptyRetries >= maxEmptyRetries;
      writeFields_(context, sheetRow, Object.assign({
        'Classification réponse IA': String(result.classification || ''),
        'Statut réponse IA': giveUp
          ? 'Erreur IA : réponse vide après ' + maxEmptyRetries + ' tentatives — à traiter à la main'
          : 'Erreur IA : réponse vide (nouvelle tentative au prochain passage, ' + emptyRetries + '/' + maxEmptyRetries + ')'
      }, giveUp ? { 'Dernier message IA (ID)': String(reply.id || '') } : {}, confirmationFields));
      continue;
    }

    // Par défaut (REPLY_AGENT_AUTO_SEND = FALSE), AUCUNE réponse n'est
    // envoyée toute seule : tout passe en brouillon à valider manuellement,
    // quelle que soit la confiance de l'IA. Seul un passage explicite de
    // REPLY_AGENT_AUTO_SEND à TRUE dans Réglages réactive l'envoi auto pour
    // les réponses à confiance élevée.
    // Licencing (G) : envoi automatique depuis le 17/10/2026 (décision
    // d'Etienne), tant que la confiance est suffisante et qu'aucun terme
    // contractuel n'est détecté (human_review_required).
    // Compte cette réponse IA pour la limite de la conversation.
    PropertiesService.getScriptProperties().setProperty(convKey, String(sentSoFar + 1));

    // 24/10/2026 (décision d'Etienne) : le moteur ne envoie JAMAIS une réponse
    // toute seule. Chaque réponse de l'IA est rédigée en brouillon, dans le
    // fil Gmail et dans le Sheet ; Etienne relit et valide l'envoi lui-même.
    const autoCountKey = autoReplyCountKey_();
    const autoToday = Number(PropertiesService.getScriptProperties().getProperty(autoCountKey) || 0);
    const parisDay = Number(Utilities.formatDate(new Date(), 'Europe/Paris', 'u')); // 1 = lundi … 7 = dimanche
    const autoOk = isTier1AutoReply_(result, classification, reply.text, body) &&
      autoToday < getNumberSetting_('REPLY_AUTO_MAX_PER_DAY', 8) &&
      parisDay <= 5;
    const needsHuman = !autoOk;

    if (needsHuman) {
      // Brouillon réel dans le fil Gmail (sous le message du prospect) : il
      // suffit d'ouvrir le lien noté dans le Sheet, relire et cliquer Envoyer.
      try {
        thread.createDraftReplyAll(plainBody_(body), initialMailOptions_(body));
      } catch (draftError) {
        logJournal_('ReplyAgent', 'Erreur création brouillon Gmail réel', String(row['Nom du SaaS'] || '') +
          ' : ' + safeError_(draftError));
      }

      if (isCommercialPartnership) {
        // Demandé par Etienne le 16/10 : toute proposition de partenariat
        // commercial (catégorie G) est aussi recensée dans un onglet dédié
        // "Licencings", pour avoir une vue d'ensemble sans fouiller dans
        // Gmail ligne par ligne.
        try {
          logPartnershipProposal_({
            nom: String(row['Nom du SaaS'] || ''),
            site: String(row['Site'] || ''),
            proposition: String(result.recipient_intent || '').trim(),
            lienMail: 'https://mail.google.com/mail/u/0/#all/' + thread.getId(),
            brouillon: body
          });
        } catch (logError) {
          logJournal_('ReplyAgent', 'Erreur log onglet Licencings', String(row['Nom du SaaS'] || '') +
            ' : ' + safeError_(logError));
        }
      }

      writeFields_(context, sheetRow, Object.assign({
        'Classification réponse IA': String(result.classification || ''),
        'Brouillon réponse IA': body,
        'Statut réponse IA': 'À valider manuellement',
        'Envoi réponse prévu': '',
        'Dernier message IA (ID)': String(reply.id || ''),
        'Notes / prochaine action': 'Brouillon prêt à valider : https://mail.google.com/mail/u/0/#all/' + thread.getId()
      }, confirmationFields));
      continue;
    }

    // Palier 1 : délai de 60 à 120 min, pour qu'Etienne puisse annuler (il
    // suffit de remplacer « Programmée » par autre chose dans « Statut réponse IA »).
    const delay = getNumberSetting_('REPLY_AUTO_DELAY_MIN', 60) +
      Math.random() * getNumberSetting_('REPLY_AUTO_DELAY_SPREAD', 60);
    PropertiesService.getScriptProperties().setProperty(autoCountKey, String(autoToday + 1));
    logJournal_('ReplyAgent', '🤖 réponse automatique programmée (palier 1)', String(row['Nom du SaaS'] || '') +
      ' : ' + classification + ', envoi dans ~' + Math.round(delay) + ' min');

    writeFields_(context, sheetRow, Object.assign({
      'Classification réponse IA': String(result.classification || ''),
      'Brouillon réponse IA': body,
      'Statut réponse IA': 'Programmée',
      'Envoi réponse prévu': new Date(Date.now() + delay * 60000),
      'Dernier message IA (ID)': String(reply.id || ''),
      'Notes / prochaine action': 'Réponse AUTO programmée (palier 1) : pour annuler, changer « Statut réponse IA » avant l\'heure d\'envoi'
    }, confirmationFields));
  }

  // Reprise (rotation) : la prochaine exécution repart de la ligne suivante,
  // jamais depuis le début, pour que toutes les lignes soient vues au fil
  // des passages même quand le budget de temps est atteint avant la fin.
  rotationProps.setProperty('REPLY_AGENT_ROTATION_INDEX', String(i));

  if (replyAgentStoppedEarly) {
    logJournal_('réponses IA', 'ℹ️ budget de temps atteint', replyAgentRowsChecked +
      ' ligne(s) vérifiée(s) sur ' + totalRows + ', reprise au prochain passage');
  }
}

// Envoie, dans le même fil Gmail, les réponses "Programmée" dont
// l'heure prévue est passée.
function processScheduledReplies_(context) {
  const now = Date.now();
  // Pas d'envoi automatique le week-end (reporté au lundi).
  if (Number(Utilities.formatDate(new Date(), 'Europe/Paris', 'u')) > 5) return;

  for (let i = 0; i < context.rows.length; i++) {
    const row = context.rows[i];

    if (String(row['Statut réponse IA'] || '').trim() !== 'Programmée') continue;

    const due = toDate_(row['Envoi réponse prévu']);
    if (!due || due.getTime() > now) continue;

    const sheetRow = CONFIG.FIRST_DATA_ROW + i;
    const thread = getThreadSafely_(row['ID conversation']);
    const recipient = String(row['Email public'] || '').trim();
    const body = String(row['Brouillon réponse IA'] || '').trim();

    if (!thread || !isValidEmail_(recipient) || !body) {
      writeFields_(context, sheetRow, {
        'Statut réponse IA': 'Erreur envoi : fil, adresse ou brouillon manquant'
      });
      continue;
    }

    try {
      // 07/12/2026 : les anciens brouillons du fil sont obsolètes dès que la réponse part :
      // on les met à la corbeille et on répond toujours au dernier VRAI message.
      thread.getMessages().forEach(function (m) { if (m.isDraft()) { try { m.moveToTrash(); } catch (e0) {} } });
      const messages = thread.getMessages().filter(function (m) { return !m.isDraft(); });
      const options = mailOptions_();
      // Pas d'emojis dans les réponses automatiques (ils peuvent mal s'afficher).
      options.htmlBody = asciiSafeHtml_(stripEmoji_(
        '<div style="background:#ffffff;font-family:Arial,Helvetica,sans-serif;' +
        'font-size:16px;line-height:1.5;color:#222;margin:0;">' +
        formatBodyHtml_(body) +
        '</div>'
      ));

      const refusReponse = controleAvantEnvoi_(recipient, 'Réponse IA', false);
      if (refusReponse) throw new Error(refusReponse);

      // 23/11/2026 : adresse à mettre en copie quand le prospect nous renvoie
      // vers un autre contact (ex. « écrivez à partnership@... »). Réglage
      // REPLY_CC_MAP = « idConversation=email;idConversation=email ».
      const ccMap = String(getSetting_('REPLY_CC_MAP') || '').split(';');
      for (let k = 0; k < ccMap.length; k++) {
        const kv = ccMap[k].split('=');
        if (kv.length === 2 && kv[0].trim() === String(row['ID conversation']).trim() &&
            isValidEmail_(kv[1].trim())) {
          const refusCc = controleAvantEnvoi_(kv[1].trim(), 'Réponse IA (copie)', false);
          if (refusCc) throw new Error(refusCc);
          options.cc = kv[1].trim();
        }
      }

      messages[messages.length - 1].replyAll(plainBody_(stripEmoji_(body)).replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1'), options);
      journaliserEnvoi_('Réponse IA', row['Nom du SaaS'], recipient, thread.getId());

      const doneFields = {
        'Statut réponse IA': 'Envoyée',
        'Envoi réponse prévu': ''
      };
      if (String(row['Dernier message IA (ID)'] || '').trim() === '*') {
        doneFields['Dernier message IA (ID)'] = String(messages[messages.length - 1].getId());
      }
      writeFields_(context, sheetRow, doneFields);

      try { upsertLicensingSuivi_(row, recipient, body); } catch (e2) {
        logJournal_('licensing', '⚠️ suivi non mis à jour', safeError_(e2));
      }
    } catch (error) {
      writeFields_(context, sheetRow, {
        'Statut réponse IA': 'Erreur envoi : ' + safeError_(error)
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Suivi licensing (07/12/2026) : onglet LICENCING SUIVI + relances automatiques.
// Colonnes (ligne 4 = en-têtes, données dès la ligne 5) : A SaaS, B Email, C Étape,
// D Priorité, E Dernier contact, F Prochaine relance, G Nb relances, H Prochaine action,
// I Relance auto, J Notes.
// ---------------------------------------------------------------------------
const LICENSING_TAB_ = 'LICENCING SUIVI';
const LICENSING_RELANCE_JOURS_ = [4, 10, 21];

function upsertLicensingSuivi_(row, recipient, body) {
  const b = String(body || '');
  if (!(b.indexOf(CONDITIONS_LINK_) !== -1 || b.indexOf(CALENDLY_LINK_) !== -1 || b.indexOf(LICENSING_LINK_) !== -1)) return;
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(LICENSING_TAB_);
  if (!sh) return;
  const last = Math.max(sh.getLastRow(), 4);
  const data = last > 4 ? sh.getRange(5, 1, last - 4, 10).getValues() : [];
  const email = String(recipient).toLowerCase();
  const today = new Date();
  const nextDate = new Date(today.getTime() + LICENSING_RELANCE_JOURS_[0] * 86400000);
  for (let i = 0; i < data.length; i++) {
    if (String(data[i][1]).toLowerCase() === email) {
      const r = 5 + i;
      sh.getRange(r, 3).setValue('📄 Conditions envoyées');
      sh.getRange(r, 5).setValue(today);
      sh.getRange(r, 6).setValue(nextDate);
      if (String(data[i][8]).trim() !== 'Terminée') sh.getRange(r, 9).setValue('Prévue');
      return;
    }
  }
  sh.appendRow([String(row['Nom du SaaS'] || ''), recipient, '📄 Conditions envoyées', '🟡',
    today, nextDate, 0, 'Relance auto J+4', 'Prévue', 'Ajouté automatiquement (réponse licensing envoyée)']);
}

function licensingReminderText_(saas, step) {
  const sig = '\n\n' + buildSignaturePlainText_();
  const hi = 'Hi ' + saas + ' team,\n\n';
  const cta = LICENSING_CTA_;
  if (step === 0) {
    return hi + 'I hope you are doing well! I just wanted to follow up on the voice licence for ' + saas +
      ', and **I\'d be happy to answer any question you may have**.\n\n' + cta + sig;
  }
  if (step === 1) {
    return hi + 'Just following up in case my last message got buried. The licence can be **tailored to ' + saas +
      '**, and a quick chat is often the easiest way to see whether it fits.\n\n' + cta + sig;
  }
  return hi + 'This is my last message on this topic, so I do not fill your inbox. If the timing is not right, **no problem at all**, ' +
    'and the offer stays available whenever you want to come back to it.\n\n' + cta + sig;
}

function processLicensingReminders_(context) {
  if (!getBoolSetting_('LICENSING_REMINDER_ENABLED')) return;
  if (Number(Utilities.formatDate(new Date(), 'Europe/Paris', 'u')) > 5) return;
  const h = Number(Utilities.formatDate(new Date(), 'Europe/Paris', 'H'));
  if (h < 8 || h >= 18) return;

  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(LICENSING_TAB_);
  if (!sh || sh.getLastRow() < 5) return;
  const data = sh.getRange(5, 1, sh.getLastRow() - 4, 10).getValues();
  let sent = 0;

  for (let i = 0; i < data.length && sent < 3; i++) {
    const d = data[i];
    const saas = String(d[0] || '').trim();
    const email = String(d[1] || '').trim();
    const etape = String(d[2] || '');
    if (!saas || !isValidEmail_(email)) continue;
    if (String(d[8]).trim() !== 'Prévue') continue;
    if (!/Intéressé|Conditions envoy/i.test(etape)) continue;

    const nb = Number(d[6] || 0);
    if (nb >= LICENSING_RELANCE_JOURS_.length) continue;

    let thread = null;
    for (let k = 0; k < context.rows.length; k++) {
      if (String(context.rows[k]['Email public'] || '').trim().toLowerCase() === email.toLowerCase()) {
        thread = getThreadSafely_(context.rows[k]['ID conversation']);
        break;
      }
    }
    if (!thread) thread = findThreadByEmail_(email);
    if (!thread) continue;

    // Un brouillon en attente dans le fil = on n'a pas encore répondu : pas de relance.
    let aBrouillon = false;
    thread.getMessages().forEach(function (m) { if (m.isDraft()) aBrouillon = true; });
    if (aBrouillon) continue;

    const jours = joursDepuisNotreDernierMessage_(thread, email);
    if (jours === null) continue; // ils ont écrit en dernier : le moteur de réponse s'en occupe
    if (jours < LICENSING_RELANCE_JOURS_[nb]) continue;
    if (jours > 60) continue;

    try {
      sendIntegrationReminder_(thread, email, licensingReminderText_(saas, nb), true);
      const r = 5 + i;
      const nbNew = nb + 1;
      sh.getRange(r, 5).setValue(new Date());
      sh.getRange(r, 7).setValue(nbNew);
      if (nbNew >= LICENSING_RELANCE_JOURS_.length) {
        sh.getRange(r, 3).setValue('❄️ Pas maintenant (réveil +3 mois)');
        sh.getRange(r, 6).setValue('');
        sh.getRange(r, 9).setValue('Terminée');
      } else {
        const delta = LICENSING_RELANCE_JOURS_[nbNew] - LICENSING_RELANCE_JOURS_[nb];
        sh.getRange(r, 6).setValue(new Date(Date.now() + delta * 86400000));
      }
      sent++;
      logJournal_('licensing', '📨 relance licensing ' + (nb + 1), saas);
    } catch (e) {
      logJournal_('licensing', '⚠️ relance licensing impossible', saas + ' : ' + safeError_(e));
    }
  }
}

function assertReplyAgentHeaders_() {
  const context = getContext_();

  [
    'Classification réponse IA',
    'Brouillon réponse IA',
    'Statut réponse IA',
    'Envoi réponse prévu',
    'Voix ajoutée (confirmée)',
    'Dernier message IA (ID)'
  ].forEach(function (header) {
    if (!context.map[header]) {
      throw new Error(
        'Colonne manquante dans Prospection : ' + header
      );
    }
  });
}

function processReplyAgentMachine() {
  // 28/10/2026 (correctif autonome) : ce passage tournait 24h/24 toutes les
  // 10 min (144 passages/jour), ce qui épuisait le quota Gmail « Trop d'appels
  // pour ce service aujourd'hui : gmail. » dès le milieu de matinée certains
  // jours (Journal script : 17-19/10, 26/10, 27/10, 28/10) et déclenchait alors
  // la pause douce partagée (gererErreurQuotaGmail_, jusqu'à 600 min, remise à
  // zéro à CHAQUE nouvel appel Gmail en échec) qui bloquait TOUS les envois
  // (1ers mails + relances) pour le reste de la journée, même quand le quota
  // d'ENVOI (MailApp) restait intact. REPLY_AGENT_AUTO_SEND reste FALSE par
  // défaut (aucun envoi auto la nuit, uniquement des brouillons relus par
  // Etienne) : vérifier les réponses entre 21h et 7h n'apporte donc rien et ne
  // coûte que du quota Gmail. Voir aussi REPLY_AGENT_CADENCE_VERSION_.
  const parisHour = Number(Utilities.formatDate(new Date(), 'Europe/Paris', 'H'));
  if (parisHour < 7 || parisHour >= 21) return;

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;

  try {
    assertSenderAlias_();
    assertRequiredHeaders_();
    assertReplyAgentHeaders_();

    const context = getContext_();

    processReplyAgentQueue_(context);
    processScheduledReplies_(context);
    try { processLicensingReminders_(context); } catch (e) {
      logJournal_('licensing', '⚠️ erreur relances licensing', safeError_(e));
    }
    // Dès que l'IA confirme l'intégration ("integration_confirmed"), le
    // prospect est déplacé immédiatement — pas besoin d'attendre le
    // prochain passage horaire du moteur principal.
    migrateConfirmedPartners_(context);
  } finally {
    lock.releaseLock();
  }
}

function processReplyAgentMachineNow() {
  processReplyAgentMachine();

  notify_(
    'Réponses automatiques traitées. Voir les colonnes "Classification ' +
    'réponse IA" / "Statut réponse IA" dans l’onglet Prospection ' +
    '(Programmée = partira au prochain passage, À valider manuellement ' +
    '= brouillon prêt mais non envoyé, Envoyée = déjà parti).'
  );
}

// Marque TOUTES les conversations ayant déjà une réponse externe comme
// « déjà vues » par l'agent, SANS générer ni envoyer aucune réponse. À
// exécuter UNE SEULE FOIS avant la toute première activation de l'agent,
// pour ne jamais répondre d'un coup à des dizaines de réponses reçues il y a
// des jours ou des semaines (ce qui paraîtrait à la fois étrange pour le
// destinataire et risquerait un envoi en rafale). Après ce passage, l'agent
// ne réagira qu'aux réponses reçues à partir de maintenant.
function skipExistingRepliesNow_() {
  assertRequiredHeaders_();
  assertReplyAgentHeaders_();

  const context = getContext_();
  let marked = 0;

  for (let i = 0; i < context.rows.length; i++) {
    const row = context.rows[i];

    if (!row['ID conversation']) continue;
    if (String(row['Classification réponse IA'] || '')) continue; // déjà traité

    const thread = getThreadSafely_(row['ID conversation']);
    if (!thread) continue;

    const reply = getLastExternalReply_(thread);
    if (!reply || !reply.id) continue;

    if (String(row['Dernier message IA (ID)'] || '') === String(reply.id)) continue;

    writeFields_(context, CONFIG.FIRST_DATA_ROW + i, {
      'Dernier message IA (ID)': String(reply.id),
      'Statut réponse IA': 'Ignorée (antérieure à l’activation de l’agent)'
    });

    marked++;
  }

  notify_(
    marked + ' conversation(s) marquée(s) comme déjà vues, sans réponse générée. ' +
    'L’agent ne réagira désormais qu’aux réponses reçues à partir de maintenant.'
  );
}

function installReplyAgentTriggers_() {
  removeReplyAgentTriggers_();

  // 28/10/2026 : 30 min (au lieu de 10) + fenêtre 7h-21h (voir
  // processReplyAgentMachine) pour ne plus épuiser le quota Gmail « Trop
  // d'appels... » en milieu de matinée.
  ScriptApp.newTrigger('processReplyAgentMachine')
    .timeBased()
    .everyMinutes(30)
    .create();

  PropertiesService.getScriptProperties().setProperty(
    'REPLY_AGENT_CADENCE_VERSION', REPLY_AGENT_CADENCE_VERSION_
  );
}

function removeReplyAgentTriggers_() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (REPLY_AGENT_HANDLERS.indexOf(trigger.getHandlerFunction()) !== -1) {
      ScriptApp.deleteTrigger(trigger);
    }
  });
}

function setupReplyAgentMachine() {
  assertSenderAlias_();
  assertRequiredHeaders_();
  assertReplyAgentHeaders_();
  installReplyAgentTriggers_();

  const hasKey = !!PropertiesService
    .getScriptProperties()
    .getProperty('ANTHROPIC_API_KEY');

  notify_(
    '🤖 Réponse automatique IA activée : vérification toutes les 10 min. ' +
    'Modèle : ' + (getSetting_('REPLY_AGENT_MODEL') || 'claude-haiku-4-5-20251001') +
    '. Indépendant de MASTER_PAUSE (ne touche que les prospects qui ont déjà répondu). ' +
    (hasKey
      ? ''
      : 'ATTENTION : clé API Claude absente (menu Prospection > Enregistrer la clé API Claude).')
  );
}

function disableReplyAgentMachine() {
  removeReplyAgentTriggers_();

  notify_(
    'Réponse automatique IA désactivée. Les brouillons déjà en attente ' +
    'restent visibles dans le Sheet (rien n’est envoyé).'
  );
}

// Test sans risque : simule un message reçu, appelle l'IA, affiche le
// résultat dans une popup. N'écrit RIEN dans le Sheet, n'envoie AUCUN mail.
function testReplyAgent() {
  const ui = getUiSafely_();

  if (!ui) {
    throw new Error('Utilisez le menu Prospection du Google Sheets pour ce test.');
  }

  const nameAnswer = ui.prompt(
    'Test réponse IA (1/2)',
    'Nom du SaaS (fictif, juste pour le contexte) :',
    ui.ButtonSet.OK_CANCEL
  );

  if (nameAnswer.getSelectedButton() !== ui.Button.OK) return;

  const saas = String(nameAnswer.getResponseText() || '').trim() || 'Test SaaS';

  const replyAnswer = ui.prompt(
    'Test réponse IA (2/2)',
    'Colle ici le message que le prospect aurait envoyé (une ligne) :',
    ui.ButtonSet.OK_CANCEL
  );

  if (replyAnswer.getSelectedButton() !== ui.Button.OK) return;

  const replyText = String(replyAnswer.getResponseText() || '').trim();

  if (!replyText) {
    ui.alert('Aucun message saisi, test annulé.');
    return;
  }

  const apiKey = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');

  if (!apiKey) {
    ui.alert(
      'Clé API Claude absente (menu Prospection > Enregistrer la clé API Claude).'
    );
    return;
  }

  let result;

  try {
    result = askReplyAgent_(apiKey, {
      saas: saas,
      contact: 'Test',
      replyText: replyText
    });
  } catch (error) {
    ui.alert('Erreur IA : ' + safeError_(error));
    return;
  }

  // Même traitement que le vrai envoi : WhatsApp + signature pour le
  // licensing, et aucun emoji. Sinon le test ne reflète pas le mail réel.
  
  if (String(result.classification || '').trim().toUpperCase() === 'G' || isPartnershipText_(result.reply_body)) {
    result.reply_body = stripEmoji_(applyWhatsAppCta_(String(result.reply_body || '')));
  }

  const confidence = Number(result.confidence);
  const needsHuman = !!result.human_review_required ||
    !isFinite(confidence) || confidence < 0.75;

  // Un seul clic OK = envoi immédiat d'un vrai e-mail de test, à
  // l'adresse du compte actuellement connecté (celui qui exécute ce
  // menu) — pas de 2e fenêtre, pas d'adresse à saisir.
  const testRecipient = Session.getEffectiveUser().getEmail();
  let sendStatus = '';

  try {
    assertSenderAlias_();
    const options = mailOptions_();
    options.htmlBody = asciiSafeHtml_(
      '<div style="background:#ffffff;font-family:Arial,Helvetica,sans-serif;' +
      'font-size:16px;line-height:1.5;color:#222;margin:0;">' +
      formatBodyHtml_(String(result.reply_body || '(vide)')) +
      '</div>'
    );

    GmailApp.sendEmail(
      testRecipient,
      '[TEST réponse IA] ' + String(result.classification || ''),
      String(result.reply_body || '(vide)'),
      options
    );

    sendStatus = '✅ E-mail de test envoyé à ' + testRecipient + ' depuis ' + CONFIG.SENDER_ALIAS + '.';
  } catch (error) {
    sendStatus = '❌ Erreur à l’envoi du test : ' + safeError_(error);
  }

  ui.alert(
    'Résultat du test',
    sendStatus + '\n\n' +
    'Catégorie : ' + String(result.classification || '?') + '\n' +
    'Confiance : ' + (isFinite(confidence) ? confidence : '?') + '\n' +
    'Validation humaine requise : ' + (needsHuman ? 'OUI — resterait en brouillon' : 'non — partirait automatiquement') + '\n' +
    'Délai recommandé avant envoi : ' + String(result.recommended_delay_minutes || '?') + ' min\n\n' +
    '--- Brouillon de réponse envoyé ---\n\n' +
    String(result.reply_body || '(vide)'),
    ui.ButtonSet.OK
  );
}

// =================================================================
// WATCHDOG — CONTRÔLE TOTAL (ajouté 13/10/2026)
//  - Vérifie chaque heure que tous les déclencheurs existent, les
//    recrée seul s'il en manque.
//  - Vérifie que la cadence d'envoi du jour est cohérente avec
//    l'heure et la limite journalière ; relance un passage si retard.
//  - Journalise tout dans un onglet masqué "Journal script".
//  - Expose un état en lecture (et un déclenchement manuel protégé
//    par secret) via doGet/doPost, pour un suivi externe (GitHub
//    Actions) qui ne dépend pas d'Apps Script.
// =================================================================

const WATCHDOG_HANDLER = 'watchdogRun';
const JOURNAL_SHEET_NAME = 'Journal script';
const WEBAPP_SECRET_PROPERTY = 'WEBAPP_SECRET';

function activerControleTotal() {
  assertSenderAlias_();
  setupSettingsSheet();
  assertRequiredHeaders_();

  installTriggers_();
  installTriggersOpp_();
  installReplyAgentTriggers_();
  installWatchdogTrigger_();

  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty(WEBAPP_SECRET_PROPERTY);

  if (!secret) {
    secret = Utilities.getUuid();
    props.setProperty(WEBAPP_SECRET_PROPERTY, secret);
  }

  getJournalSheet_();

  notify_(
    'Contrôle total activé : moteur SaaS, Opportunités, réponse IA et ' +
    'watchdog horaire sont tous installés et surveillés.\n\n' +
    'Secret du pont web (à garder, ne jamais coller ailleurs que dans un ' +
    'secret GitHub) : ' + secret
  );
}

function installWatchdogTrigger_() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === WATCHDOG_HANDLER) {
      ScriptApp.deleteTrigger(trigger);
    }
  });

  ScriptApp.newTrigger(WATCHDOG_HANDLER)
    .timeBased()
    .everyHours(1)
    .create();
}

function getJournalSheet_() {
  const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  let sheet = ss.getSheetByName(JOURNAL_SHEET_NAME);

  if (!sheet) {
    sheet = ss.insertSheet(JOURNAL_SHEET_NAME);
    sheet.getRange(1, 1, 1, 4).setValues([
      ['Date', 'Étape', 'Résultat', 'Détail']
    ]);

    try {
      sheet.hideSheet();
    } catch (error) {
      // pas grave si ça échoue (ex. dernier onglet visible) ; on continue
    }
  }

  return sheet;
}

// Retrouve le fil Gmail d'un prospect par son adresse (repli quand l'identifiant
// de conversation enregistré n'existe plus dans la boîte d'envoi). Lecture seule.
function findThreadByEmail_(email) {
  const address = String(email || '').trim().toLowerCase();
  if (!address || address.indexOf('@') === -1) return null;
  try {
    const threads = GmailApp.search(
      '(from:' + address + ' OR to:' + address + ') -in:drafts', 0, 1
    );
    return threads && threads.length ? threads[0] : null;
  } catch (error) {
    return null;
  }
}

// Contrôle de couverture : toutes les conversations entrantes des 7 derniers
// jours dans la boîte d'envoi doivent être rattachées à une ligne du Sheet.
// Celles qui ne le sont pas sont journalisées (lecture seule, aucun envoi).
function auditerBoiteReponses_(context) {
  const sender = String(CONFIG.SENDER_ALIAS || '').toLowerCase();
  const knownThreads = {};
  context.rows.forEach(function (row) {
    const tid = String(row['ID conversation'] || '');
    if (tid) knownThreads[tid] = true;
  });

  const threads = GmailApp.search('in:inbox newer_than:7d -from:' + sender, 0, 60);
  const unmatched = [];

  threads.forEach(function (thread) {
    if (knownThreads[thread.getId()]) return;
    const messages = thread.getMessages();
    const last = messages[messages.length - 1];
    const from = String(last.getFrom() || '');
    if (from.toLowerCase().indexOf(sender) !== -1) return;
    if (/no-?reply|mailer-daemon|postmaster/i.test(from)) return;
    unmatched.push(from.replace(/<.*$/, '').trim() + ' — ' + String(last.getSubject() || '').slice(0, 60));
  });

  PropertiesService.getScriptProperties().setProperty('AUDIT_NON_RATTACHEES', String(unmatched.length));
  if (unmatched.length) {
    logJournal_('audit boîte', '⚠️ réponses non rattachées', unmatched.length + ' : ' + unmatched.slice(0, 8).join(' | '));
  } else {
    logJournal_('audit boîte', '✅ OK', 'toutes les conversations entrantes (7 jours) sont rattachées au Sheet');
  }
}

// Copie les réponses reçues (début du message) dans l'onglet « Réponses reçues »
// pour qu'elles soient lisibles depuis le Sheet, sans accès Gmail supplémentaire.
// Lecture seule : n'envoie rien, ne modifie ni les états ni les textes de mails.
const REPONSES_SHEET_NAME = 'Réponses reçues';
const REPONSES_HEADERS = [
  'Date copie', 'Date du message', 'Nom du SaaS', 'Email public',
  'Statut', 'Classification IA', 'Extrait du message', 'ID conversation'
];

function copierReponsesRecues_(context) {
  const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  let sheet = ss.getSheetByName(REPONSES_SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(REPONSES_SHEET_NAME);

  const sender = String(CONFIG.SENDER_ALIAS || '').toLowerCase();
  const now = Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'yyyy-MM-dd HH:mm');
  const out = [];
  let read = 0;

  // Historique : on ajoute seulement les réponses pas encore copiées
  // (clé = conversation + date du message). Rien n'est effacé.
  const existing = {};
  const lastRow = sheet.getLastRow();
  if (lastRow < 1) {
    sheet.getRange(1, 1, 1, REPONSES_HEADERS.length).setValues([REPONSES_HEADERS]);
  } else if (lastRow >= 2) {
    sheet.getRange(2, 1, lastRow - 1, REPONSES_HEADERS.length).getValues().forEach(function (r) {
      // Google Sheets convertit automatiquement une chaine "yyyy-MM-dd HH:mm"
      // ecrite dans une cellule en date (Apps Script la relit alors comme un
      // objet Date, pas comme la chaine d'origine) : sans cette normalisation,
      // la cle de deduplication ne correspondait jamais a celle recalculee
      // plus bas (via Utilities.formatDate), et CHAQUE reponse deja copiee
      // etait reinseree a chaque passage horaire depuis le 20/10/2026 (environ
      // 30 reponses dupliquees une trentaine de fois). Repere le 27/10/2026.
      const dateCopieeKey = (r[1] instanceof Date)
        ? Utilities.formatDate(r[1], CONFIG.TIME_ZONE, 'yyyy-MM-dd HH:mm')
        : String(r[1]);
      existing[String(r[7]) + '|' + dateCopieeKey] = true;
    });
  }

  // 08/11/2026 : les nouvelles réponses passent en priorité ; les conversations
  // déjà copiées ne sont relues qu'une sur 12 par passage (rotation), au lieu
  // de toutes les heures.
  const copieProps = PropertiesService.getScriptProperties();
  const decalageCopie = Number(copieProps.getProperty('COPIE_ROTATION') || 0);
  const dejaCopiees = {};
  Object.keys(existing).forEach(function (cle) { dejaCopiees[cle.split('|')[0]] = true; });
  let rangAncien = 0;

  context.rows.forEach(function (row) {
    const statut = String(row['Statut prospection'] || '');
    const etat = String(row['État envoi'] || '');
    const threadId = String(row['ID conversation'] || '');
    if (!threadId) return;
    if (statut.indexOf('Réponse') === -1 && etat.indexOf('Réponse') === -1) return;
    if (dejaCopiees[threadId]) {
      if (((rangAncien++ + decalageCopie) % 12) !== 0) return;
    } else if (read >= 40) {
      return;
    }

    read++;
    // 18/11/2026 : une conversation introuvable ou sans message du prospect (rebond,
    // réponse automatique, fil supprimé) ne peut jamais être copiée : on inscrit une
    // ligne repère une seule fois, pour qu'elle ne reste pas « pas encore copiée ».
    const reperer = function (texte) {
      if (existing[threadId + '|n/a']) return;
      existing[threadId + '|n/a'] = true;
      out.push([now, 'n/a', row['Nom du SaaS'] || '', row['Email public'] || '',
        statut || etat, row['Classification réponse IA'] || '', texte, threadId]);
    };
    const thread = getThreadSafely_(threadId);
    if (!thread) { reperer('(conversation introuvable dans la boîte)'); return; }

    const fromProspect = thread.getMessages().filter(function (message) {
      return String(message.getFrom() || '').toLowerCase().indexOf(sender) === -1;
    });
    if (!fromProspect.length) { reperer('(aucun message du prospect dans ce fil)'); return; }

    const last = fromProspect[fromProspect.length - 1];
    const dateMsg = Utilities.formatDate(last.getDate(), CONFIG.TIME_ZONE, 'yyyy-MM-dd HH:mm');
    if (existing[threadId + '|' + dateMsg]) return;
    // 18/11/2026 : message complet (1500 car.) pour que Claude puisse répondre à ta place dans le chat.
    const extrait = String(last.getPlainBody() || '').split(/\n+On .{5,120} wrote:/)[0].replace(/\s+/g, ' ').trim().slice(0, 1500);

    out.push([
      now,
      dateMsg,
      row['Nom du SaaS'] || '',
      row['Email public'] || '',
      statut || etat,
      row['Classification réponse IA'] || '',
      extrait,
      threadId
    ]);
  });

  if (out.length) {
    sheet.getRange(sheet.getLastRow() + 1, 1, out.length, REPONSES_HEADERS.length).setValues(out);
  }
  copieProps.setProperty('COPIE_ROTATION', String((decalageCopie + 1) % 12));
  logJournal_('réponses', '✅ copiées', out.length + ' nouvelle(s) réponse(s) ajoutée(s) à l’historique');
}

function logJournal_(step, result, detail) {
  try {
    const sheet = getJournalSheet_();

    sheet.appendRow([
      Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'yyyy-MM-dd HH:mm:ss'),
      step,
      result,
      detail || ''
    ]);

    const maxRows = 2000;
    const lastRow = sheet.getLastRow();

    if (lastRow > maxRows + 1) {
      sheet.deleteRows(2, lastRow - maxRows - 1);
    }
  } catch (error) {
    // le journal ne doit jamais faire planter le watchdog lui-même
    console.log('Journal indisponible : ' + safeError_(error));
  }
}

function watchdogRun() {
  const lock = LockService.getScriptLock();

  if (!lock.tryLock(10000)) return;

  try {
    watchdogBody_();
  } catch (error) {
    logJournal_('watchdog', '⚠️ ERREUR', safeError_(error));
  } finally {
    lock.releaseLock();
  }
}

// EN NÉGOCIATION (22/10/2026) : TOUS les SaaS qui ont répondu positivement (intégration,
// partenariat, proposition), sauf voix déjà ajoutée et refus. Deux groupes :
//  - ID ENVOYÉ : mail de réponse parti avec l'ID de Corentin
//  - À VALIDER : ID pas encore parti, Etienne valide l'envoi
// Onglet « EN NÉGOCIATION », reconstruit à chaque passage horaire. Lecture seule : aucun mail touché.
const VOICE_ID_CORENTIN = 'IHngRooVccHyPqB4uQkG';
const NEGO_SHEET_NAME = 'EN NÉGOCIATION';
const NEGO_NCOL = 12;
const NEGO_HEADERS = [
  'Nom du SaaS', 'Email', 'Catégorie', 'ID envoyé', 'Statut actuel', 'Action',
  'Conversation Gmail', 'Réponse envoyée (à la main)', 'Relance 1 (confirmation ID)', 'Relance 2 (confirmation ID)',
  'Partenariat activé', 'Fermer la négociation'
];

// Relance de confirmation d'ID envoyée À LA DEMANDE (case « Relance 1 / 2 » cochée
// par Etienne dans EN NÉGOCIATION, puis clic sur le menu). Aucun envoi automatique.
// Garde-fous : MASTER_PAUSE vérifié par l'appelant ; ici, voix déjà présente (banni),
// refus détecté, déjà envoyée, plage horaire / rafale (controleAvantEnvoi_).
function envoyerRelanceConfirmationID_(context, row, i, n) {
  const nom = String(row['Nom du SaaS'] || '');
  const champ = 'Relance intégration ' + n + ' envoyée';

  if (row[champ]) return nom + ' : relance ' + n + ' déjà envoyée';
  if (n === 2 && !row['Relance intégration 1 envoyée']) {
    return nom + ' : envoyez d’abord la relance 1';
  }
  if (isPresentBanned_(row)) return nom + ' : bloqué (voix déjà présente chez ce SaaS)';
  if (/reject|refus/i.test(String(row['Classification réponse IA'] || ''))) {
    return nom + ' : refus détecté, aucune relance';
  }

  const recipient = String(row['Email public'] || '').trim();
  const thread = getThreadSafely_(row['ID conversation']);

  if (!thread) return nom + ' : conversation Gmail introuvable';

  try {
    waitForSendSlot_();
    sendIntegrationReminder_(
      thread,
      recipient,
      n === 1 ? integrationFollowUp1_(row) : integrationFollowUp2_(row),
      true
    );

    const fields = {};
    fields[champ] = new Date();
    writeFields_(context, CONFIG.FIRST_DATA_ROW + i, fields);

    return nom + ' : relance ' + n + ' envoyée ✅';
  } catch (error) {
    return nom + ' : non envoyée (' + safeError_(error) + ')';
  }
}

// Catégorie affichée dans EN NÉGOCIATION (02/11/2026) : LICENCING (bleu) = le SaaS parle
// licence / rémunération / partenariat commercial (classification G) ; PARTENARIAT (rose) =
// le SaaS accepte d'ajouter la voix (A, B, F : ID, intégration, précisions).
function categorieNego_(cls) {
  return /^\s*G\b|COMMERCIAL|PARTNERSHIP/i.test(String(cls || '')) ? 'LICENCING' : 'PARTENARIAT';
}

// Ordre des colonnes dans l'onglet : la case « Fermer la négociation » est en A (06/11/2026).
// En interne, le code garde l'ordre historique (fermer en dernier) : on convertit à l'écriture et à la lecture.
function versFeuille_(ligne) {
  return [ligne[ligne.length - 1]].concat(ligne.slice(0, ligne.length - 1));
}

function colorerCategorieNego_(sh, premiereLigne, lignes) {
  for (let k = 0; k < lignes.length; k++) {
    const licencing = lignes[k][2] === 'LICENCING';
    sh.getRange(premiereLigne + k, 4)
      .setBackground(licencing ? '#1a73e8' : '#e91e8c')
      .setFontColor('#ffffff').setFontWeight('bold').setHorizontalAlignment('center');
  }
}

function majSuiviOui_(context, opts) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const ancien = ss.getSheetByName('Suivi oui');
  if (ancien) ss.deleteSheet(ancien);
  let sh = ss.getSheetByName(NEGO_SHEET_NAME);
  if (!sh) sh = ss.insertSheet(NEGO_SHEET_NAME);
  const gidProspection = ss.getSheetByName(CONFIG.SHEET_NAME).getSheetId();

  // Cases « Partenariat activé » cochées à la main dans l'onglet (lues AVANT la
  // reconstruction, qui efface l'onglet). Coché = le SaaS passe partenaire actif.
  const cochees = {};
  const cocheesR1 = {};
  const cocheesR2 = {};
  const cocheesRep = {};
  if (sh.getLastRow() >= 6) {
    sh.getRange(6, 1, sh.getLastRow() - 5, NEGO_NCOL).getValues().map(function (l) {
      return l.slice(1).concat([l[0]]);
    }).forEach(function (line) {
      if (!line[0]) return;
      const cle = normalizeName_(line[0]);
      if (line[8] === true) cocheesR1[cle] = true;
      if (line[9] === true) cocheesR2[cle] = true;
      if (line[10] === true) cochees[cle] = true;
      if (line[7] === true) cocheesRep[cle] = true;
    });
  }

  // Relances de confirmation d'ID : envoyées UNIQUEMENT quand Etienne clique sur le
  // menu (opts.envoyer), jamais par le passage horaire. Jamais pendant MASTER_PAUSE.
  const resultats = [];
  if (opts && opts.envoyer) {
    if (getBoolSetting_('MASTER_PAUSE')) {
      if (Object.keys(cocheesR1).length || Object.keys(cocheesR2).length) {
        resultats.push('⏸ MASTER_PAUSE est à TRUE : aucune relance envoyée (vos cases restent cochées).');
      }
    } else {
      assertSenderAlias_();
      context.rows.forEach(function (row, i) {
        if (!row['Nom du SaaS']) return;
        const cle = normalizeName_(row['Nom du SaaS']);
        if (cocheesR1[cle]) resultats.push(envoyerRelanceConfirmationID_(context, row, i, 1));
        if (cocheesR2[cle]) resultats.push(envoyerRelanceConfirmationID_(context, row, i, 2));
      });
    }
  }

  const envoye = [];
  const aValider = [];
  context.rows.forEach(function (row, i) {
    if (row['Nom du SaaS'] && cochees[normalizeName_(row['Nom du SaaS'])]) {
      if (row['Voix ajoutée (confirmée)'] !== true) {
        writeFields_(context, CONFIG.FIRST_DATA_ROW + i, { 'Voix ajoutée (confirmée)': true });
      }
      return;
    }
    const cls = String(row['Classification réponse IA'] || '');
    if (!row['Nom du SaaS'] || row['Voix ajoutée (confirmée)'] === true) return;
    if (/ne plus contacter/i.test(String(row['Statut prospection'] || ''))) return;
    if (!/^\s*(A|B|F|G)\b|INTEGRATION|PARTNERSHIP|PROPOSAL/i.test(cls)) return;
    if (/reject|refus/i.test(cls)) return;

    const statut = String(row['Statut réponse IA'] || '');
    const brouillon = String(row['Brouillon réponse IA'] || '');
    const idDansTexte = brouillon.indexOf(VOICE_ID_CORENTIN) !== -1;
    const idEnvoye = idDansTexte && /^Envoyée/i.test(statut);
    const ligneSheet = CONFIG.FIRST_DATA_ROW + i;
    const threadId = String(row['ID conversation'] || '').trim();

    const lienGmail = threadId
      ? '=HYPERLINK("https://mail.google.com/mail/u/0/?authuser=' + encodeURIComponent(CONFIG.SENDER_ALIAS) +
        '#all/' + threadId + '";"Ouvrir la conversation")'
      : '—';
    const lienBrouillon = '=HYPERLINK("https://docs.google.com/spreadsheets/d/' + CONFIG.SPREADSHEET_ID +
      '/edit#gid=' + gidProspection + '&range=AN' + ligneSheet + '";"Voir le brouillon")';

    const ligne = [
      String(row['Nom du SaaS']),
      String(row['Email public'] || ''),
      categorieNego_(cls),
      idEnvoye ? 'Oui' : 'Non',
      statut.substring(0, 80) || '—',
      '',
      lienGmail,
      cocheesRep[normalizeName_(row['Nom du SaaS'])] === true,
      !!row['Relance intégration 1 envoyée'] || cocheesR1[normalizeName_(row['Nom du SaaS'])] === true,
      !!row['Relance intégration 2 envoyée'] || cocheesR2[normalizeName_(row['Nom du SaaS'])] === true,
      false,
      false
    ];
    if (idEnvoye) {
      ligne[5] = 'Rien à faire : attendre l\'ajout de la voix';
      envoye.push(ligne);
    } else {
      ligne[5] = idDansTexte
        ? 'Valider l\'envoi de l\'ID (brouillon prêt)'
        : 'Rédiger puis valider l\'envoi de l\'ID';
      aValider.push(ligne);
    }
  });

  // Les SaaS cochés passent en partenaires actifs (même logique que la case
  // « Voix ajoutée (confirmée) ») : ajoutés à « Partenaires actifs » et sortis d'ici.
  migrateConfirmedPartners_(context);

  sh.clear();
  sh.getRange(1, 1, 300, NEGO_NCOL).breakApart();
  const NAVY = '#14213d', JAUNE = '#ffd54f', TEAL = '#0e6e7e', ENTETE = '#dce8f2';
  const VERT = '#e3f4e8', ORANGE = '#fde9d4', ROUGE = '#b34700';

  sh.getRange(1, 1).setValue('EN NÉGOCIATION — SaaS qui disent oui');
  sh.getRange(2, 1).setValue(
    (envoye.length + aValider.length) + ' SaaS disent oui   ·   ' + envoye.length + ' ID envoyé(s)   ·   ' +
    aValider.length + ' à valider par vous');
  sh.getRange(3, 1).setValue('Mis à jour automatiquement chaque heure. Aucun envoi ne part sans votre validation.');
  sh.getRange(1, 1, 1, NEGO_NCOL).merge().setBackground(NAVY).setFontColor('#ffffff').setFontWeight('bold')
    .setFontSize(18).setHorizontalAlignment('center');
  sh.getRange(2, 1, 1, NEGO_NCOL).merge().setBackground(JAUNE).setFontColor(NAVY).setFontWeight('bold')
    .setFontSize(15).setHorizontalAlignment('center');
  sh.getRange(3, 1, 1, NEGO_NCOL).merge().setBackground('#f5f5f5').setFontColor('#555555').setFontStyle('italic')
    .setFontSize(10).setHorizontalAlignment('center');

  // Une seule liste, sans ligne vide ni double en-tête : bandeau en ligne 4, en-tête en ligne 5,
  // puis les SaaS à valider, et en dernier ceux dont l'ID est déjà parti (fal, aicut…).
  // Tant que la voix n'est pas validée, aucun SaaS ne sort de cette liste.
  let r = 4;
  sh.getRange(r, 1, 1, NEGO_NCOL).merge()
    .setValue('⏳ À VALIDER PAR ETIENNE : ' + (aValider.length + envoye.length) + ' SaaS en négociation')
    .setBackground(ROUGE).setFontColor('#ffffff').setFontWeight('bold').setFontSize(13).setHorizontalAlignment('left');
  r++;
  sh.getRange(r, 1, 1, NEGO_NCOL).setValues([versFeuille_(NEGO_HEADERS)]).setBackground(ENTETE).setFontWeight('bold')
    .setFontColor(NAVY).setFontSize(10);
  r++;
  if (aValider.length) {
    sh.getRange(r, 1, aValider.length, NEGO_NCOL).setValues(aValider.map(versFeuille_)).setBackground(ORANGE).setFontSize(10)
      .setFontColor('#1a1a1a');
    sh.getRange(r, 1, aValider.length, 1).insertCheckboxes();
    sh.getRange(r, 9, aValider.length, 4).insertCheckboxes();
    colorerCategorieNego_(sh, r, aValider);
    r += aValider.length;
  }
  if (envoye.length) {
    sh.getRange(r, 1, envoye.length, NEGO_NCOL).setValues(envoye.map(versFeuille_)).setBackground(VERT).setFontWeight('bold')
      .setFontColor('#14532d').setFontSize(11);
    sh.getRange(r, 1, envoye.length, 1).insertCheckboxes();
    sh.getRange(r, 9, envoye.length, 4).insertCheckboxes();
    colorerCategorieNego_(sh, r, envoye);
    r += envoye.length;
  }
  const derniereLigne = Math.max(r - 1, 5);

  const widths = [150, 200, 220, 130, 90, 300, 320, 180, 170, 150, 150, 140];
  widths.forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
  sh.setRowHeight(1, 52);
  sh.setRowHeight(2, 44);
  sh.getRange(1, 1, derniereLigne, NEGO_NCOL).setWrap(true).setVerticalAlignment('middle');
  sh.getRange(1, 8, derniereLigne, 1).setFontColor('#1155cc');

  return resultats;
}

function watchdogBody_() {
  // Quota Gmail restant, visible à chaque passage horaire dans Réglages (QUOTA_GMAIL_RESTANT),
  // même quand les envois sont en pause.
  try {
    setSetting_('QUOTA_GMAIL_RESTANT', MailApp.getRemainingDailyQuota() + ' (lu à ' +
      Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'HH:mm') + ')');
  } catch (error) {
    // Lecture du quota impossible : on continue le passage.
  }
  checkTriggers_();
  checkCadence_();
  // 08/11/2026 : bilan santé placé ici, AVANT les étapes lentes (Postmaster,
  // vérification Gmail, copie des réponses), pour qu'il tourne à chaque passage
  // même si une de ces étapes est bloquée par le quota Gmail.
  try {
    bilanSante_();
  } catch (error) {
    logJournal_('santé', '⚠️ bilan impossible', safeError_(error));
  }
  try {
    surveillerPostmaster_();
  } catch (error) {
    logJournal_('Postmaster', 'ℹ️ lecture impossible (sans effet sur les envois)', safeError_(error));
  }
  try {
    verifierEnvoisGmail_();
  } catch (error) {
    logJournal_('watchdog', 'Erreur vérification Gmail', safeError_(error));
  }
  try {
    const contextReponses = getContext_();
    copierReponsesRecues_(contextReponses);
    auditerBoiteReponses_(contextReponses);
    majSuiviOui_(contextReponses);
    ecrireTauxSegments_(contextReponses);
    try { corrigerBrouillonsWhatsApp_(); } catch (e) { logJournal_('Brouillons', 'Erreur correction brouillons', safeError_(e)); }
  } catch (error) {
    logJournal_('réponses', 'Erreur copie', safeError_(error));
  }
}

// =================================================================
// BILAN SANTÉ (08/11/2026) : passage horaire, en fin de watchdog.
//  - Contrôle une liste fixe (déclencheurs, quota, pause, détection des
//    réponses, copie, réponses non rattachées, erreurs récentes).
//  - Répare seul ce qui peut l'être (relance de la détection si elle est
//    en retard pendant la plage d'envoi, hors cooldown).
//  - Écrit le résultat dans l'onglet visible « Santé moteur ».
//  - Envoie un e-mail au responsable : une fois à chaque nouvelle version
//    (mise à jour + objectif), et si un contrôle critique ❌ reste en échec
//    (au plus un toutes les 6 h).
// Ne contacte aucun prospect.
// =================================================================
const SANTE_SHEET_NAME = 'Santé moteur';
const OBJECTIF_VERSION_COURANTE = 'Pause licensing jusqu’en janvier : les réponses de type licensing sont stockées (étoile Gmail + onglet Licencings) sans brouillon ni envoi (réglage LICENSING_PAUSE). Précédemment : Réponses sur consigne : quand un SaaS nous renvoie vers un autre contact (ex. partnership@), la réponse part dans le même fil avec cette adresse en copie (réglage REPLY_CC_MAP). Précédemment : Réduire les rebonds (option 2) : les adresses que le vérificateur ne peut pas confirmer (inconnues, greylistées) ne reçoivent plus de premier mail ; les catch-all partent toujours en fin de file ; mode strict possible (réglage EMAIL_STRICT). Précédemment : Page licensing pas prête : aucune réponse automatique contenant son lien ne part (elle reste en brouillon) tant que le réglage LICENSING_PAGE_READY est FALSE. Précédemment : Réponses reçues : le message complet du SaaS (1500 caractères, sans citation) est copié dans le Sheet pour pouvoir y répondre sur consigne dans le chat. Précédemment : Licensing : le moteur dit seulement que le licensing est possible et renvoie vers la page licensing (plus aucune durée, exclusivité ni mode de paiement écrits). Précédemment : Plus aucun lien ni phrase WhatsApp dans les réponses : seule la page licensing est partagée, et les brouillons déjà créés sont corrigés automatiquement. Précédemment : Optimisation autonome : taux de réponse par segment (onglet « Taux par segment ») qui ordonne la file des 50 envois, adresses catch-all en fin de file, relances d’intégration réactivées pour les SaaS qui ont l’ID, copie des réponses sans blocage. Précédemment : Licensing : le moteur présente maintenant une licence non exclusive à paiement unique (2 ans ou à vie) au lieu de « paiement plus commission ». Précédemment : Réponses 100 % automatiques : toutes les catégories partent seules, sauf contrat/montant/exclusivité/confiance faible (brouillon). Précédemment : Réponses automatiques palier 1 : refus polis et simples intérêts licensing partent seuls après 1 à 2 h (annulable), plafond 8/jour, le reste reste en brouillon. Précédemment : Réponses licencing : le lien de la page licensing (corentinvoice.live/#/licensing, qui renvoie vers WhatsApp) remplace le lien WhatsApp direct. Précédemment : réponses aux refus ElevenLabs : le brouillon propose maintenant un contrat de licence (phrase du mail 1 + question en gras), sauf refus ferme ou SaaS sans bibliothèque de voix. Précédemment : vérificateur d’adresses réparé : il appelait une mauvaise adresse et ne vérifiait rien, il bloque maintenant les adresses invalides avant l’envoi. Précédemment : partenaire actif automatique : quand un SaaS répond que ta voix marche déjà chez lui avec le Voice ID (ex. NanoGPT), il passe seul dans Partenaires actifs et ses relances s’arrêtent. Précédemment : réduire les rebonds : une adresse hello@ ne part que si le vérificateur répond « valide » (sinon mise de côté). Précédemment : les rebonds passagers ne comptent plus et sont réessayés, la réponse du vérificateur d’adresse est journalisée, les adresses hello@ partent en dernier. Rappel : nouveau mail 1 (question sur la bibliothèque de voix, preuve par les grandes marques, phrase de licensing, soulignement). Rappel : priorité aux nouveaux contacts : les relances classiques sont limitées à 10 par jour (réglage MAX_FOLLOWUPS_PER_DAY). Rappel de la version précédente : éviter le blocage « Trop d’appels Gmail » : l’agent IA et la copie des réponses ne relisent plus tous les fils, seulement ceux qui ont reçu un message. Détection des réponses par une seule recherche, bilan santé horaire avec réparation automatique et alerte e-mail.';

function getSanteSheet_() {
  const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  return ss.getSheetByName(SANTE_SHEET_NAME) || ss.insertSheet(SANTE_SHEET_NAME);
}

function bilanSante_() {
  const props = PropertiesService.getScriptProperties();
  const now = new Date();
  const stamp = Utilities.formatDate(now, CONFIG.TIME_ZONE, 'yyyy-MM-dd HH:mm:ss');
  const heure = Number(Utilities.formatDate(now, CONFIG.TIME_ZONE, 'H'));
  const enPlage = heure >= 8 && heure < 20;
  const controles = [];

  // 1. Déclencheurs
  const presents = {};
  ScriptApp.getProjectTriggers().forEach(function (t) { presents[t.getHandlerFunction()] = true; });
  const attendus = MACHINE_HANDLERS.concat(OPP_MACHINE_HANDLERS, REPLY_AGENT_HANDLERS, [WATCHDOG_HANDLER]);
  const manquants = attendus.filter(function (h) { return !presents[h]; });
  controles.push(manquants.length
    ? { nom: 'Déclencheurs', statut: '❌', detail: 'manquants : ' + manquants.join(', '), action: 'recréation tentée à ce passage, toujours absents' }
    : { nom: 'Déclencheurs', statut: '✅', detail: attendus.length + ' déclencheurs présents', action: 'aucune' });

  // 2. Quota d'envoi Gmail
  let quota = -1;
  try { quota = MailApp.getRemainingDailyQuota(); } catch (error) { quota = -1; }
  controles.push(quota < 0
    ? { nom: 'Quota d’envoi Gmail', statut: '⚠️', detail: 'lecture impossible', action: 'aucune' }
    : { nom: 'Quota d’envoi Gmail', statut: quota < 20 ? '⚠️' : '✅', detail: quota + ' envois restants aujourd’hui', action: 'aucune' });

  // 3. Pause volontaire
  controles.push(getBoolSetting_('MASTER_PAUSE')
    ? { nom: 'Envois', statut: '⚠️', detail: 'à l’arrêt (MASTER_PAUSE = TRUE)', action: 'aucune : arrêt volontaire' }
    : { nom: 'Envois', statut: '✅', detail: 'actifs', action: 'aucune' });

  // 4. Détection des réponses (relancée ici si elle est en retard pendant la plage d'envoi)
  const ageDetectionH = function () {
    const dernier = Number(props.getProperty('DETECT_REPLIES_LAST_OK_AT') || 0);
    return dernier ? (Date.now() - dernier) / 3600000 : Infinity;
  };
  let actionDetection = 'aucune';
  if (enPlage && ageDetectionH() > 2 && cooldownRestantMin_() === 0) {
    try {
      detectReplies_(getContext_());
      actionDetection = ageDetectionH() <= 0.1
        ? 'détection relancée : terminée ✅'
        : 'détection relancée : pas encore terminée (reprise au prochain passage)';
    } catch (error) {
      actionDetection = 'détection relancée : échec (' + safeError_(error) + ')';
    }
  }
  const ageH = ageDetectionH();
  const bloqueeAt = Number(props.getProperty('DETECT_REPLIES_BLOQUEE_AT') || 0);
  const bloqueeRecemment = bloqueeAt > 0 && (Date.now() - bloqueeAt) < 3 * 3600000;
  let statutDetection = '✅';
  if (enPlage && ageH > 2) statutDetection = '❌';
  else if (bloqueeRecemment) statutDetection = '⚠️';
  controles.push({
    nom: 'Détection des réponses',
    statut: statutDetection,
    detail: (ageH === Infinity ? 'jamais terminée' : 'dernier passage complet il y a ' + (Math.round(ageH * 10) / 10) + ' h') +
      (bloqueeRecemment ? ' · Gmail bloqué en lecture récemment' : ''),
    action: actionDetection
  });

  // 5. Copie des réponses dans « Réponses reçues »
  const context = getContext_();
  const copiees = {};
  const shRep = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName(REPONSES_SHEET_NAME);
  if (shRep && shRep.getLastRow() >= 2) {
    shRep.getRange(2, 8, shRep.getLastRow() - 1, 1).getValues().forEach(function (r) {
      copiees[String(r[0])] = true;
    });
  }
  const sansCopie = {};
  context.rows.forEach(function (row) {
    const etat = String(row['Statut prospection'] || '') + ' ' + String(row['État envoi'] || '');
    const id = String(row['ID conversation'] || '');
    if (id && /Réponse/.test(etat) && !copiees[id]) sansCopie[id] = true;
  });
  const nbSansCopie = Object.keys(sansCopie).length;
  controles.push(nbSansCopie
    ? { nom: 'Copie des réponses', statut: '⚠️', detail: nbSansCopie + ' réponse(s) pas encore copiée(s) dans « Réponses reçues »', action: 'copie relancée à chaque passage (60 max)' }
    : { nom: 'Copie des réponses', statut: '✅', detail: 'toutes les réponses connues sont copiées', action: 'aucune' });

  // 6. Conversations entrantes non rattachées au Sheet (mesuré par l'audit)
  const nonRattachees = Number(props.getProperty('AUDIT_NON_RATTACHEES') || 0);
  controles.push(nonRattachees
    ? { nom: 'Réponses non rattachées', statut: '⚠️', detail: nonRattachees + ' conversation(s) entrante(s) absente(s) du Sheet (7 jours)', action: 'à vérifier à la main dans Gmail' }
    : { nom: 'Réponses non rattachées', statut: '✅', detail: 'aucune', action: 'aucune' });

  // 7. Erreurs journalisées pendant les 2 dernières heures
  const journal = getJournalSheet_();
  const limite = Utilities.formatDate(new Date(Date.now() - 2 * 3600000), CONFIG.TIME_ZONE, 'yyyy-MM-dd HH:mm:ss');
  let erreurs = 0;
  const lastJ = journal.getLastRow();
  if (lastJ >= 2) {
    const n = Math.min(150, lastJ - 1);
    journal.getRange(lastJ - n + 1, 1, n, 4).getValues().forEach(function (r) {
      const d = r[0] instanceof Date ? Utilities.formatDate(r[0], CONFIG.TIME_ZONE, 'yyyy-MM-dd HH:mm:ss') : String(r[0]);
      if (String(r[1]) !== 'santé' && d >= limite && /❌|ERREUR|Erreur/.test(String(r[1]) + ' ' + String(r[2]))) erreurs++;
    });
  }
  controles.push(erreurs === 0
    ? { nom: 'Erreurs des 2 dernières heures', statut: '✅', detail: 'aucune', action: 'aucune' }
    : { nom: 'Erreurs des 2 dernières heures', statut: erreurs >= 5 ? '❌' : '⚠️', detail: erreurs + ' erreur(s) journalisée(s), détail dans « Journal script »', action: 'aucune (à lire)' });

  // Synthèse
  const nbKo = controles.filter(function (c) { return c.statut === '❌'; }).length;
  const nbAl = controles.filter(function (c) { return c.statut === '⚠️'; }).length;
  const reponsesAJour = statutDetection === '✅' && nbSansCopie === 0;

  // Onglet visible « Santé moteur »
  const sh = getSanteSheet_();
  const lignes = [
    ['Bilan santé du moteur PROOF IA', '', '', ''],
    ['Dernier bilan', stamp, 'Version en ligne', CONFIG.CODE_VERSION],
    ['Objectif de cette version', OBJECTIF_VERSION_COURANTE, '', ''],
    ['Réponses à jour', reponsesAJour ? 'oui' : 'non', 'Résumé', nbKo + ' critique(s) ❌ · ' + nbAl + ' à surveiller ⚠️'],
    ['', '', '', ''],
    ['Contrôle', 'Statut', 'Détail', 'Action automatique']
  ].concat(controles.map(function (c) { return [c.nom, c.statut, c.detail, c.action]; }));
  sh.clear();
  sh.getRange(1, 1, lignes.length, 4).setValues(lignes).setWrap(true).setVerticalAlignment('middle');
  sh.getRange(1, 1).setFontSize(14).setFontWeight('bold');
  sh.getRange(2, 1, 3, 1).setFontWeight('bold');
  sh.getRange(4, 1, 1, 1).setFontWeight('bold');
  sh.getRange(4, 3, 1, 1).setFontWeight('bold');
  sh.getRange(6, 1, 1, 4).setFontWeight('bold');
  sh.setColumnWidth(1, 220);
  sh.setColumnWidth(2, 90);
  sh.setColumnWidth(3, 420);
  sh.setColumnWidth(4, 320);

  logJournal_('santé', nbKo ? '❌ bilan : contrôle(s) critique(s)' : (nbAl ? '⚠️ bilan : à surveiller' : '✅ bilan : tout est OK'),
    nbKo + ' critique(s), ' + nbAl + ' à surveiller');

  // E-mail : une fois par nouvelle version, ou si un contrôle critique reste en échec (au plus toutes les 6 h)
  const versionNouvelle = props.getProperty('SANTE_VERSION_VUE') !== CONFIG.CODE_VERSION;
  const dernierMail = Number(props.getProperty('SANTE_ALERTE_AT') || 0);
  const alerteCritique = nbKo > 0 && (Date.now() - dernierMail) > 6 * 3600000;
  if (!versionNouvelle && !alerteCritique) return;

  const to = String(getSetting_('REPORT_TO')).trim() || Session.getEffectiveUser().getEmail();
  if (!isValidEmail_(to)) return;

  const sujet = versionNouvelle
    ? 'Moteur PROOF IA mis à jour : version ' + CONFIG.CODE_VERSION
    : 'Alerte moteur PROOF IA : ' + nbKo + ' contrôle(s) critique(s)';
  const detailMail = controles.map(function (c) {
    return c.statut + ' ' + c.nom + ' : ' + c.detail + (c.action !== 'aucune' ? ' (' + c.action + ')' : '');
  }).join('\n');
  const corps = [
    versionNouvelle
      ? 'Le moteur a été mis à jour (version ' + CONFIG.CODE_VERSION + ').'
      : 'Un ou plusieurs contrôles critiques sont en échec.',
    'Objectif de cette version : ' + OBJECTIF_VERSION_COURANTE,
    '',
    'Bilan du ' + stamp + ' :',
    detailMail,
    '',
    'Détail complet : https://docs.google.com/spreadsheets/d/' + CONFIG.SPREADSHEET_ID + ' (onglet « Santé moteur »).'
  ].join('\n');

  try {
    GmailApp.sendEmail(to, sujet, corps, { name: 'Moteur PROOF IA' });
    if (versionNouvelle) props.setProperty('SANTE_VERSION_VUE', CONFIG.CODE_VERSION);
    if (alerteCritique) props.setProperty('SANTE_ALERTE_AT', String(Date.now()));
  } catch (error) {
    logJournal_('santé', '⚠️ e-mail d’alerte non envoyé', safeError_(error));
  }
}

// Lecture seule : pour les lignes en « Erreur — vérifier Gmail » ou « Doublon »,
// regarde dans le fil Gmail si un mail a bien été envoyé depuis la boîte du
// moteur, et l'écrit dans « Notes / prochaine action ». Ne modifie ni l'état
// d'envoi ni aucun brouillon.
function verifierEnvoisGmail_() {
  const context = getContext_();
  const today = Utilities.formatDate(new Date(), 'Europe/Paris', 'dd/MM');
  const sender = String(CONFIG.SENDER_ALIAS || '').toLowerCase();
  let checked = 0;

  for (let i = 0; i < context.rows.length && checked < 40; i++) {
    const row = context.rows[i];
    const etat = String(row['État envoi'] || '');
    if (!/Erreur — vérifier Gmail|Doublon/.test(etat)) continue;
    if (/Gmail vérifié/.test(String(row['Notes / prochaine action'] || ''))) continue;

    const sheetRow = CONFIG.FIRST_DATA_ROW + i;
    const thread = row['ID conversation'] ? getThreadSafely_(row['ID conversation']) : null;
    checked++;

    let note;
    if (!thread) {
      note = 'Gmail vérifié le ' + today + ' : fil introuvable';
    } else {
      const sent = thread.getMessages().some(function (message) {
        return String(message.getFrom() || '').toLowerCase().indexOf(sender) !== -1;
      });
      note = 'Gmail vérifié le ' + today + (sent ? ' : mail envoyé trouvé dans le fil' : ' : aucun envoi trouvé dans le fil');
    }

    writeFields_(context, sheetRow, {
      'Notes / prochaine action': note
    });
  }
}

function checkTriggers_() {
  const present = {};

  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    present[trigger.getHandlerFunction()] = true;
  });

  const expected = MACHINE_HANDLERS
    .concat(OPP_MACHINE_HANDLERS)
    .concat(REPLY_AGENT_HANDLERS)
    .concat([WATCHDOG_HANDLER]);

  const missing = expected.filter(function (handler) {
    return !present[handler];
  });

  if (!missing.length) {
    logJournal_('déclencheurs', '✅ OK', expected.length + ' présents');
  } else {
    if (
      missing.indexOf('processProspectionMachine') !== -1 ||
      missing.indexOf('discoverProspectsDaily') !== -1 ||
      missing.indexOf('sendDailyReport') !== -1
    ) {
      installTriggers_();
    }

    if (missing.indexOf('processOpportunitesMachine') !== -1) {
      installTriggersOpp_();
    }

    if (missing.indexOf('processReplyAgentMachine') !== -1) {
      installReplyAgentTriggers_();
    }

    if (missing.indexOf(WATCHDOG_HANDLER) !== -1) {
      installWatchdogTrigger_();
    }

    logJournal_('déclencheurs', '⚠️ recréés', missing.join(', '));
  }

  // 28/10/2026 (correctif autonome) : le déclencheur processReplyAgentMachine
  // peut être PRÉSENT mais encore réglé sur l'ancienne cadence (10 min,
  // 24h/24) si le code vient d'être mis à jour — ce bloc tourne donc aussi
  // quand rien n'est « manquant » ci-dessus. Réinstallation UNE SEULE fois :
  // REPLY_AGENT_CADENCE_VERSION empêche toute réinstallation répétée inutile.
  if (
    missing.indexOf('processReplyAgentMachine') === -1 &&
    PropertiesService.getScriptProperties().getProperty('REPLY_AGENT_CADENCE_VERSION') !==
      REPLY_AGENT_CADENCE_VERSION_
  ) {
    installReplyAgentTriggers_();
    logJournal_(
      'déclencheurs',
      '🔁 cadence réponses IA mise à jour',
      "processReplyAgentMachine : 10 min 24h/24 -> 30 min, fenêtre 7h-21h Paris " +
        "(correctif anti quota Gmail 'Trop d'appels...')"
    );
  }
}

// Détecte un blocage de quota Gmail aujourd'hui : compte les lignes en
// « Trop d'appels… » dans Erreur envoi. La référence est prise à la première
// vérification du jour ; toute hausse ensuite = quota atteint aujourd'hui.
function quotaGmailAtteintAujourdhui_(context, todayKey) {
  const props = PropertiesService.getScriptProperties();
  const count = context.rows.filter(function (row) {
    return /Trop d.appels/i.test(String(row['Erreur envoi'] || ''));
  }).length;
  const baseKey = 'QUOTA_ERR_BASE_' + todayKey;
  if (props.getProperty(baseKey) === null) {
    props.setProperty(baseKey, String(count));
  }
  const base = Number(props.getProperty(baseKey) || 0);
  const blocked = count > base;
  if (blocked) {
    props.setProperty('QUOTA_BLOCKED', todayKey);
  }
  return blocked;
}

// Sonde après blocage : si Gmail avait bloqué la veille (ou plus tôt), la
// première vérification du jour repart prudemment à 3 envois par passage au
// lieu de l'ancienne limite. Ensuite la hausse normale (+2 par heure, sans
// nouveau blocage) remonte le rythme. Si Gmail bloque encore, la limite ne
// monte pas et le blocage est journalisé.
function sondeGmailApresBlocage_(todayKey) {
  const props = PropertiesService.getScriptProperties();
  const lastBlock = props.getProperty('QUOTA_BLOCKED');
  if (!lastBlock || lastBlock === todayKey) return;

  const probeKey = 'SONDE_' + todayKey;
  if (props.getProperty(probeKey) !== null) return;

  props.setProperty(probeKey, '1');
  const before = getNumberSetting_('MAX_SENDS_PER_RUN', 5);
  const probe = Math.min(3, before);
  setSetting_('MAX_SENDS_PER_RUN', String(probe));
  logJournal_('sonde Gmail', 'ℹ️ reprise prudente',
    'blocage vu le ' + lastBlock + ' : MAX_SENDS_PER_RUN ' + before + ' → ' + probe + ' aujourd’hui pour tester Gmail');

  // Correctif 17/11/2026 (pilote autonome) : QUOTA_BLOCKED n'était jamais
  // effacé, seulement réécrit sur un NOUVEAU blocage. Comme lastBlock reste
  // "une date différente d'aujourd'hui" tous les jours suivants tant qu'aucun
  // nouveau blocage ne survient, cette sonde se redéclenchait chaque matin et
  // ramenait MAX_SENDS_PER_RUN à 3, même des jours après un blocage résolu
  // (vu dans Journal script : "blocage vu le 2026-11-06" répété identique du
  // 07/11 au 17/11, 11 jours de suite, empêchant toute remontée durable).
  // On efface la marque ici, une fois la journée de prudence posée : si Gmail
  // bloque à nouveau, gererErreurQuotaGmail_/quotaGmailAtteintAujourdhui_
  // la remettent aussitôt avec la date du jour, donc la prudence reprend
  // normalement le lendemain sans rien perdre en sécurité.
  props.deleteProperty('QUOTA_BLOCKED');
}

// Optimisation automatique du rythme : quand le contrôle horaire constate un
// retard, on augmente MAX_SENDS_PER_RUN de 2 (jamais au-delà de
// MAX_SENDS_PER_RUN_CEILING, défaut 15). DAILY_LIMIT, MASTER_PAUSE et les
// règles de sécurité ne sont jamais modifiés ici. Chaque changement est
// journalisé. L'ajustement Postmaster (rapport quotidien) reste prioritaire
// et peut ramener la limite vers le bas si la réputation baisse.
//
// Ajout 05/11/2026 (pilote autonome) : avant de remonter, on vérifie le taux
// de rebonds des 3 derniers jours (règle Etienne : > 5 % → baisser, jamais
// remonter). Sans ce garde-fou, ce contrôle horaire effaçait en boucle la
// baisse qualité décidée par le pilote dès que le retard réapparaissait —
// observé les 02/11, 04/11, puis deux fois le 05/11 (10h09 et 11h09, à
// seulement 34 min d'écart) dans Journal script, chaque fois annulé à la
// main. La baisse elle-même reste décidée par le pilote (diagnostic plus
// large que ce seul ratio) ; ici on se contente de ne plus remonter tant
// que le taux est trop haut, ce qui arrête la bascule.
function ajusterRythmeAuto_(sentToday, expectedByNow, context) {
  const ceiling = getNumberSetting_('MAX_SENDS_PER_RUN_CEILING', 15);
  const current = getNumberSetting_('MAX_SENDS_PER_RUN', 5);

  if (current >= ceiling) {
    logJournal_('optimisation', 'ℹ️ plafond atteint',
      'MAX_SENDS_PER_RUN=' + current + ' (plafond ' + ceiling + ') — envoyés=' + sentToday + ' attendu≈' + expectedByNow);
    return;
  }

  if (context) {
    const limit3j = Date.now() - 3 * 86400000;
    const sent3j = context.rows.filter(function (row) {
      const sentAt = toDate_(row['Date envoi']);
      return sentAt && sentAt.getTime() >= limit3j;
    }).length;
    const bounces3j = recentBounceCount_(context);

    if (sent3j > 0 && bounces3j / sent3j > 0.05) {
      logJournal_('optimisation', 'ℹ️ hausse bloquée (rebonds)',
        'retard mais rebonds ' + bounces3j + '/' + sent3j + ' (' +
        (100 * bounces3j / sent3j).toFixed(1) + '%) sur 3 j > 5% — MAX_SENDS_PER_RUN reste à ' +
        current + ' (envoyés=' + sentToday + ' attendu≈' + expectedByNow + ')');
      return;
    }
  }

  const next = Math.min(ceiling, current + 2);
  setSetting_('MAX_SENDS_PER_RUN', String(next));
  logJournal_('optimisation', '✅ auto',
    'retard : MAX_SENDS_PER_RUN ' + current + ' → ' + next + ' (plafond ' + ceiling + ') — envoyés=' + sentToday + ' attendu≈' + expectedByNow);
}

function checkCadence_() {
  try {
    const tz = CONFIG.TIME_ZONE;
    const now = new Date();
    const weekdaysOnly = getBoolSetting_('WEEKDAYS_ONLY');
    const startHour = getNumberSetting_('SEND_START_HOUR', 8);
    const endHour = getNumberSetting_('SEND_END_HOUR', 19);
    const dailyLimit = getNumberSetting_('DAILY_LIMIT', CONFIG.DAILY_LIMIT);

    const dow = Number(Utilities.formatDate(now, tz, 'u'));
    const hour = Number(Utilities.formatDate(now, tz, 'H'));
    const inWindow = (!weekdaysOnly || dow <= 5) &&
      hour >= startHour && hour < endHour;

    if (!inWindow) {
      logJournal_('cadence', 'ℹ️ hors plage', 'jour/heure hors fenêtre d’envoi');
      return;
    }

    const todayKey = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
    const context = getContext_();

    const sentToday = context.rows.filter(function (row) {
      const sentAt = toDate_(row['Date envoi']);
      return sentAt &&
        Utilities.formatDate(sentAt, tz, 'yyyy-MM-dd') === todayKey;
    }).length;

    const elapsed = Math.max(0, hour - startHour);
    const span = Math.max(1, endHour - startHour);
    const expectedByNow = Math.floor(dailyLimit * elapsed / span);

    const quotaHit = quotaGmailAtteintAujourdhui_(context, todayKey);
    sondeGmailApresBlocage_(todayKey);

    if (sentToday + 5 < expectedByNow) {
      logJournal_(
        'cadence', '⚠️ retard',
        'envoyés=' + sentToday + ' attendu≈' + expectedByNow
      );

      if (quotaHit) {
        logJournal_('quota Gmail', '⚠️ atteint aujourd’hui',
          'pas de hausse ni de relance forcée avant demain — envoyés=' + sentToday);
        return;
      }

      try {
        ajusterRythmeAuto_(sentToday, expectedByNow, context);
        runMachine_(true);
        logJournal_('rattrapage', '✅ relancé', 'passage forcé exécuté');
      } catch (errorRun) {
        logJournal_('rattrapage', '⚠️ ERREUR', safeError_(errorRun));
      }
    } else {
      logJournal_(
        'cadence', '✅ OK',
        'envoyés=' + sentToday + ' attendu≈' + expectedByNow
      );
    }
  } catch (error) {
    logJournal_('cadence', '⚠️ ERREUR', safeError_(error));
  }
}

// ---------------------------------------------------------------
// PONT WEB (doGet/doPost) — état et commandes protégés par secret
// ---------------------------------------------------------------

function checkWebappSecret_(e) {
  const expected = PropertiesService
    .getScriptProperties()
    .getProperty(WEBAPP_SECRET_PROPERTY);

  const given = e && e.parameter && e.parameter.secret;

  return !!expected && given === expected;
}

function jsonResponse_(object) {
  return ContentService
    .createTextOutput(JSON.stringify(object))
    .setMimeType(ContentService.MimeType.JSON);
}

function buildStatusPayload_() {
  const tz = CONFIG.TIME_ZONE;
  const now = new Date();
  const todayKey = Utilities.formatDate(now, tz, 'yyyy-MM-dd');

  let sentToday = null;
  try {
    const context = getContext_();
    sentToday = context.rows.filter(function (row) {
      const sentAt = toDate_(row['Date envoi']);
      return sentAt &&
        Utilities.formatDate(sentAt, tz, 'yyyy-MM-dd') === todayKey;
    }).length;
  } catch (error) {
    sentToday = null;
  }

  const triggers = ScriptApp.getProjectTriggers().map(function (trigger) {
    return trigger.getHandlerFunction();
  });

  let journalTail = [];
  try {
    const sheet = getJournalSheet_();
    const lastRow = sheet.getLastRow();
    const from = Math.max(2, lastRow - 19);
    if (lastRow >= 2) {
      journalTail = sheet.getRange(from, 1, lastRow - from + 1, 4).getValues();
    }
  } catch (error) {
    journalTail = [];
  }

  return {
    now: now.toISOString(),
    codeVersion: CONFIG.CODE_VERSION || null,
    masterPause: getBoolSetting_('MASTER_PAUSE'),
    autoSend: getBoolSetting_('AUTO_SEND'),
    dailyLimit: getNumberSetting_('DAILY_LIMIT', CONFIG.DAILY_LIMIT),
    sentToday: sentToday,
    sendWindow: {
      weekdaysOnly: getBoolSetting_('WEEKDAYS_ONLY'),
      startHour: getNumberSetting_('SEND_START_HOUR', 8),
      endHour: getNumberSetting_('SEND_END_HOUR', 19)
    },
    triggers: triggers,
    journalTail: journalTail
  };
}

function doGet(e) {
  if (!checkWebappSecret_(e)) {
    return jsonResponse_({ error: 'secret invalide ou manquant' });
  }

  const action = e.parameter.action || 'status';

  if (action === 'status') {
    return jsonResponse_(buildStatusPayload_());
  }

  return jsonResponse_({ error: 'action GET inconnue : ' + action });
}

function doPost(e) {
  if (!checkWebappSecret_(e)) {
    return jsonResponse_({ error: 'secret invalide ou manquant' });
  }

  const action = (e.parameter && e.parameter.action) || 'none';

  if (action === 'processQueue') {
    try {
      runMachine_(true);
      return jsonResponse_({ ok: true, status: buildStatusPayload_() });
    } catch (error) {
      return jsonResponse_({ ok: false, error: safeError_(error) });
    }
  }

  if (action === 'watchdog') {
    try {
      watchdogBody_();
      return jsonResponse_({ ok: true, status: buildStatusPayload_() });
    } catch (error) {
      return jsonResponse_({ ok: false, error: safeError_(error) });
    }
  }

  return jsonResponse_({ error: 'action POST inconnue : ' + action });
}

// Fonction neutre, sans aucun effet de bord, uniquement pour vérifier que
// l'appel via l'API Apps Script (scripts.run, authentifié) fonctionne avant
// d'exécuter de vraies fonctions métier.
function pingTest() {
  return {
    ok: true,
    date: Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'yyyy-MM-dd HH:mm:ss'),
    user: Session.getEffectiveUser().getEmail()
  };
}

// FIN DU SCRIPT COMPLET

// ENVOI LICENCING — 5 propositions validées (aperçu du 17/10/2026).
// Lancer une seule fois, lundi 19/10 entre 8h et 19h (Paris), depuis le menu.
// Supprime les anciens brouillons Gmail de chaque fil, puis envoie dans le fil.
// Inworld est exclu (déjà répondu à la main le 08/10).
const LICENCING_LUNDI_ = [
  {
    saas: 'Voice-Swap',
    greet: 'Hi there,',
    paras: [
      'Thanks a lot for getting back to me. I\'m definitely interested in a native integration with Voice-Swap.',
      '**Voice ID & API:** IHngRooVccHyPqB4uQkG. The existing voice can be integrated without a new recording.',
      '**Licensing:** In general, one payment for the integration (recording, strategy, etc.) plus a commission. The details can be discussed once we have a clearer picture of your needs.',
      'You\'ll find the technical specs and examples on my main website: https://corentinvoice.live/',
      WHATSAPP_CTA_
    ],
    closing: 'Looking forward to it.'
  },
  {
    saas: 'poddubstudio',
    greet: 'Hi Poddub team,',
    paras: [
      'Thanks a lot for your detailed message. Multilingual dubbing is a good fit for this voice.',
      '**Voice ID & API:** IHngRooVccHyPqB4uQkG. Integration does not require a new recording.',
      '**Languages:** 15+ languages, with the same voice identity across markets.',
      '**Licensing:** In general, one payment for the integration (recording, strategy, etc.) plus a commission. I\'m happy to discuss the structure that works for your platform.',
      'You\'ll find the technical specs and examples on my main website: https://corentinvoice.live/',
      WHATSAPP_CTA_
    ],
    closing: 'Looking forward to discussing this further.'
  },
  {
    saas: 'VidUp',
    greet: 'Hi VidUp team,',
    paras: [
      'Thanks a lot for the detailed guidance, this is really helpful.',
      '**Voice ID & API:** IHngRooVccHyPqB4uQkG.',
      '**Licensing:** In general, one payment for the integration (recording, strategy, etc.) plus a commission. I\'m happy to start from your Enterprise licensing terms and discuss the structure.',
      'You\'ll find the language list and examples on my main website: https://corentinvoice.live/',
      WHATSAPP_CTA_
    ],
    closing: 'Looking forward to speaking with your sales team.'
  },
  {
    saas: 'PiGenTek',
    greet: 'Hi Aniruddha,',
    paras: [
      'Thanks a lot for this. I\'m very interested in PiGenTek\'s Professional Voices direction, and I think this could be a good fit.',
      '**Studio recording:** A dedicated session can be arranged from a script you provide, if needed.',
      '**Languages:** 15+ languages, with the same professional voice identity.',
      '**Attribution:** Yes, I\'m comfortable with my voice being listed as a named option inside PiGenTek.',
      '**Licensing:** In general, one payment for the integration (recording, strategy, etc.) plus a commission. I\'d be glad to review your licensing framework and to be an early pilot partner.',
      'You\'ll find the technical specs and examples on my main website: https://corentinvoice.live/',
      WHATSAPP_CTA_
    ],
    closing: 'Looking forward to this.'
  },
  {
    saas: 'Qiroq',
    greet: 'Hi Aditya,',
    paras: [
      'Thanks a lot for the positive response. I\'m excited about bringing the voice to Qiroq.',
      '**Voice ID & API:** IHngRooVccHyPqB4uQkG.',
      '**Licensing:** In general, one payment for the integration (recording, strategy, etc.) plus a commission. My current setup should allow me to license the voice to multiple platforms, depending on the terms we agree on.',
      'You\'ll find the technical specs and language availability on my main website: https://corentinvoice.live/',
      WHATSAPP_CTA_
    ],
    closing: 'Looking forward to exploring this further.'
  }
];

function envoyerLicencingLundi_() {
  const ui = SpreadsheetApp.getUi();
  // Désactivé le 19/10/2026 : les 5 mails sont envoyés à la main par Etienne.
  SpreadsheetApp.getUi().alert('Désactivé : les propositions licencing sont envoyées à la main.');
  return;
  const parisParts = Utilities.formatDate(new Date(), 'Europe/Paris', 'u H').split(' ');
  const dayOfWeek = Number(parisParts[0]);
  const hour = Number(parisParts[1]);

  if (dayOfWeek > 5 || hour < 8 || hour >= 19) {
    ui.alert('Envoi annulé : ce bouton n\'envoie que du lundi au vendredi, entre 8h et 19h (Paris).');
    return;
  }

  if (getBoolSetting_('MASTER_PAUSE')) {
    ui.alert('Envoi annulé : MASTER_PAUSE est à TRUE dans Réglages.');
    return;
  }

  const confirm = ui.alert(
    'Envoyer les 5 propositions licencing maintenant ?',
    'Les anciens brouillons Gmail de ces 5 fils seront supprimés, puis chaque mail sera envoyé dans son fil.',
    ui.ButtonSet.OK_CANCEL
  );
  if (confirm !== ui.Button.OK) return;

  const context = getContext_();
  const props = PropertiesService.getScriptProperties();
  const results = [];

  LICENCING_LUNDI_.forEach(function (item) {
    const row = context.rows.find(function (r) {
      return String(r['Nom du SaaS'] || '').trim() === item.saas;
    });
    if (!row || !row['ID conversation']) {
      results.push(item.saas + ' : fil introuvable');
      return;
    }

    const key = 'LICENCING_SENT_' + row['ID conversation'];
    if (props.getProperty(key)) {
      results.push(item.saas + ' : déjà envoyé');
      return;
    }

    const thread = getThreadSafely_(row['ID conversation']);
    if (!thread) {
      results.push(item.saas + ' : fil introuvable');
      return;
    }

    // Supprime les anciens brouillons de ce fil avant d'envoyer.
    GmailApp.getDrafts().forEach(function (draft) {
      try {
        if (draft.getMessage().getThread().getId() === thread.getId()) {
          draft.deleteDraft();
        }
      } catch (error) {
        logJournal_('Licencings', 'Erreur suppression brouillon', item.saas + ' : ' + safeError_(error));
      }
    });

    const body = [item.greet, item.paras.join('\n\n'), item.closing, LICENCING_SIGNATURE_].join('\n\n');

    waitForSendSlot_();
    thread.replyAll(plainBody_(stripEmoji_(body)), {
      htmlBody: asciiSafeHtml_(stripEmoji_(
        '<div style="font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:#222;margin:0;">' +
        formatBodyHtml_(body) +
        '</div>'
      )),
      name: CONFIG.SENDER_NAME
    });
    props.setProperty(key, new Date().toISOString());
    results.push(item.saas + ' : envoyé');
  });

  ui.alert('Résultat :\n' + results.join('\n'));
}
