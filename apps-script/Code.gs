/**
 * Espaço Angélica do Carmo - Google Apps Script Backend (Code.gs)
 * Configuração Segura de Produção com validação obrigatória via ScriptProperties.
 *
 * Planilha Oficial: https://docs.google.com/spreadsheets/d/1dB23gq_EiQtCT-TQcdEK1yHV0lk5X0TkkIZKbnqTRs0/edit
 * Aba: Agendamentos
 */

var TARGET_SPREADSHEET_ID = "1dB23gq_EiQtCT-TQcdEK1yHV0lk5X0TkkIZKbnqTRs0";
// Use the same existing Drive folder that feeds the official portfolio gallery.
var PHOTO_FOLDER_ID = "1JGypjL9OqGL5i2OUrjiGMKxkWD11YuAw";
var STUDIO_TIMEZONE = "America/Sao_Paulo";
var MIN_PUBLIC_BOOKING_LEAD_MINUTES = 30;
var ANGELINA_PUBLIC_BOOKING_LEAD_MINUTES = 0;

function buildDriveImageUrl_(fileId, size) {
  var id = String(fileId || "").trim();
  if (!id) return "";
  return "https://drive.google.com/thumbnail?id=" + id + "&sz=" + (size || "w1000");
}

function normalizeDriveImageUrl_(rawUrl) {
  var url = String(rawUrl || "").trim();
  if (!url) return "";
  var ucMatch = url.match(/^https?:\/\/drive\.google\.com\/uc\?(?:[^#]*&)?id=([a-zA-Z0-9_-]+)/i);
  if (ucMatch && ucMatch[1]) {
    return buildDriveImageUrl_(ucMatch[1], "w1000");
  }
  var fileMatch = url.match(/^https?:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i);
  if (fileMatch && fileMatch[1]) {
    return buildDriveImageUrl_(fileMatch[1], "w1000");
  }
  return url;
}

function uploadImageToDrive(base64Data, fileName, mimeType) {
  try {
    if (!base64Data || !fileName || !mimeType) {
      throw new Error(
        'Image data, file name and MIME type are required.'
      );
    }

    const allowedTypes = [
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif'
    ];

    if (allowedTypes.indexOf(mimeType) === -1) {
      throw new Error('Unsupported image file type.');
    }

    const decodedData = Utilities.base64Decode(base64Data);

    if (decodedData.length > 10 * 1024 * 1024) {
      throw new Error('Image must be 10 MB or smaller.');
    }

    const folder = DriveApp.getFolderById(PHOTO_FOLDER_ID);

    const safeFileName = String(fileName)
      .replace(/[\\/:*?"<>|]/g, '_');

    const blob = Utilities.newBlob(
      decodedData,
      mimeType,
      safeFileName
    );

    const file = folder.createFile(blob);

    return 'https://drive.google.com/thumbnail?id=' +
      file.getId() +
      '&sz=w1000';

  } catch (error) {
    console.error('Image upload failed:', error);

    throw new Error(
      'Image upload failed: ' + error.message
    );
  }
}

var ADMIN_PERSISTENT_SESSIONS_KEY = "ADMIN_PERSISTENT_SESSIONS";
var ADMIN_PERSISTENT_SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 dias com renovação automática no uso
var ADMIN_PERSISTENT_SESSION_SLIDE_THRESHOLD_MS = 60 * 24 * 60 * 60 * 1000;
var ADMIN_PERSISTENT_SESSION_MAX_ENTRIES = 20;

function hashAdminSessionValue_(value) {
  var text = String(value || "");
  if (typeof Utilities !== "undefined" && typeof Utilities.computeDigest === "function" && Utilities.DigestAlgorithm) {
    var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text);
    var hex = "";
    for (var i = 0; i < digest.length; i++) {
      var byteVal = digest[i] < 0 ? digest[i] + 256 : digest[i];
      hex += ("0" + byteVal.toString(16)).slice(-2);
    }
    return hex;
  }
  return text;
}

function getAdminPasswordFingerprint_(props) {
  var configuredPassword = String(props.getProperty("ADMIN_PASSWORD") || "");
  if (!configuredPassword) return "";
  return hashAdminSessionValue_("pw:" + configuredPassword).slice(0, 16);
}

function loadPersistentAdminSessions_(props) {
  try {
    var raw = String(props.getProperty(ADMIN_PERSISTENT_SESSIONS_KEY) || "").trim();
    if (!raw) return {};
    var parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (err) {
    return {};
  }
}

function savePersistentAdminSessions_(props, sessionsMap) {
  var now = Date.now();
  var validEntries = [];
  Object.keys(sessionsMap || {}).forEach(function(key) {
    var entry = sessionsMap[key];
    if (!entry || typeof entry !== "object") return;
    if (Number(entry.expiresAt || 0) <= now) return;
    validEntries.push({ key: key, entry: entry });
  });
  validEntries.sort(function(a, b) {
    return Number(b.entry.lastUsedAt || b.entry.createdAt || 0) - Number(a.entry.lastUsedAt || a.entry.createdAt || 0);
  });
  var trimmed = {};
  var limit = Math.min(validEntries.length, ADMIN_PERSISTENT_SESSION_MAX_ENTRIES);
  for (var i = 0; i < limit; i++) {
    trimmed[validEntries[i].key] = validEntries[i].entry;
  }
  if (typeof props.setProperty === "function") {
    props.setProperty(ADMIN_PERSISTENT_SESSIONS_KEY, JSON.stringify(trimmed));
  }
}

function parseCachedAdminSession_(rawCached, currentPwFp) {
  if (!rawCached) return null;
  var text = String(rawCached || "").trim();
  if (!text) return null;
  if (text === "1" || (currentPwFp && text === currentPwFp)) {
    return { valid: true, session: true, role: "owner", professionalId: "angelica", canViewOwnSummary: true };
  }
  if (text.charAt(0) === "{") {
    try {
      var parsed = JSON.parse(text);
      if (parsed && parsed.role === "owner") {
        if (!currentPwFp || !parsed.pwFp || parsed.pwFp === currentPwFp) {
          return { valid: true, session: true, role: "owner", professionalId: "angelica", canViewOwnSummary: true };
        }
        return null;
      }
      if (parsed && parsed.role === "professional" && parsed.professionalId) {
        var prof = resolveBookingProfessional_(parsed.professionalId);
        if (prof && !prof.isOwner && prof.active !== false && prof.accessPinHash && prof.accessPinHash === parsed.pinFp) {
          return {
            valid: true,
            session: true,
            role: "professional",
            professionalId: prof.id,
            professionalName: prof.name,
            canViewOwnSummary: prof.canViewOwnSummary === true
          };
        }
      }
    } catch (parseErr) {}
  }
  return null;
}

function validateAuthorization(tokenProvided) {
  var provided = String(tokenProvided || "").trim();
  if (!provided) return { valid: false, error: "Acesso não autorizado: token de autorização inválido ou ausente." };

  var props = PropertiesService.getScriptProperties();
  var expectedToken = String(props.getProperty("APPS_SCRIPT_TOKEN") || "").trim();
  if (expectedToken && provided === expectedToken) {
    return { valid: true, role: "owner", professionalId: "angelica", canViewOwnSummary: true };
  }

  var currentPwFp = getAdminPasswordFingerprint_(props);

  try {
    var cached = CacheService.getScriptCache().get("ADMIN_SESSION_" + provided);
    var parsedCache = parseCachedAdminSession_(cached, currentPwFp);
    if (parsedCache) {
      return parsedCache;
    }
  } catch (cacheError) {
    console.error("Unable to validate admin session cache: " + cacheError);
  }

  try {
    var tokenHash = hashAdminSessionValue_(provided);
    var sessions = loadPersistentAdminSessions_(props);
    var entry = sessions[tokenHash];
    var now = Date.now();
    if (entry && Number(entry.expiresAt || 0) > now) {
      var entryRole = entry.role === "professional" ? "professional" : "owner";
      if (entryRole === "owner") {
        if (!currentPwFp || !entry.pwFp || entry.pwFp === currentPwFp) {
          try {
            CacheService.getScriptCache().put(
              "ADMIN_SESSION_" + provided,
              JSON.stringify({ role: "owner", professionalId: "angelica", pwFp: currentPwFp || "" }),
              21600
            );
          } catch (reCacheErr) {}

          if (Number(entry.expiresAt) - now < ADMIN_PERSISTENT_SESSION_SLIDE_THRESHOLD_MS) {
            try {
              entry.lastUsedAt = now;
              entry.expiresAt = now + ADMIN_PERSISTENT_SESSION_TTL_MS;
              sessions[tokenHash] = entry;
              savePersistentAdminSessions_(props, sessions);
            } catch (slideErr) {}
          }
          return { valid: true, session: true, persistent: true, role: "owner", professionalId: "angelica", canViewOwnSummary: true };
        }
      } else {
        var prof = resolveBookingProfessional_(entry.professionalId);
        if (prof && !prof.isOwner && prof.active !== false && prof.accessPinHash && prof.accessPinHash === entry.pinFp) {
          try {
            CacheService.getScriptCache().put(
              "ADMIN_SESSION_" + provided,
              JSON.stringify({ role: "professional", professionalId: prof.id, pinFp: prof.accessPinHash }),
              21600
            );
          } catch (reCacheProfErr) {}
          return {
            valid: true,
            session: true,
            persistent: true,
            role: "professional",
            professionalId: prof.id,
            professionalName: prof.name,
            canViewOwnSummary: prof.canViewOwnSummary === true
          };
        }
      }
    }
  } catch (persistentError) {
    console.error("Unable to validate persistent admin session: " + persistentError);
  }

  return {
    valid: false,
    error: expectedToken
      ? "Acesso não autorizado: sessão inválida ou expirada."
      : "Configuração incompleta: APPS_SCRIPT_TOKEN ausente nas Propriedades do Script."
  };
}

function createAdminSession(password, professionalId) {
  var props = PropertiesService.getScriptProperties();
  var targetProfId = normalizeProfessionalIdServer_(professionalId);
  var now = Date.now();

  // Individual professional login (restricted exclusively to her own calendar, never owner financials)
  if (professionalId && targetProfId !== "angelica") {
    var prof = resolveBookingProfessional_(targetProfId);
    if (!prof || prof.isOwner) {
      return { status: "error", success: false, message: "Profissional não encontrada." };
    }
    if (prof.active === false) {
      return { status: "error", success: false, message: "Este perfil de profissional está pausado." };
    }
    if (!prof.accessPinHash) {
      return {
        status: "error",
        success: false,
        message: "Nenhuma senha individual configurada para " + prof.shortName + ". Solicite à Angélica em Equipe & Profissionais."
      };
    }
    var providedPin = String(password || "").trim();
    if (!providedPin || hashAdminSessionValue_(providedPin) !== prof.accessPinHash) {
      return { status: "error", success: false, message: "Senha individual incorreta para " + prof.shortName + "." };
    }
    var profToken = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
    try {
      CacheService.getScriptCache().put(
        "ADMIN_SESSION_" + profToken,
        JSON.stringify({ role: "professional", professionalId: prof.id, pinFp: prof.accessPinHash }),
        21600
      );
    } catch (profCacheErr) {}
    try {
      var profLock = LockService.getScriptLock();
      profLock.waitLock(5000);
      try {
        var profSessions = loadPersistentAdminSessions_(props);
        profSessions[hashAdminSessionValue_(profToken)] = {
          role: "professional",
          professionalId: prof.id,
          pinFp: prof.accessPinHash,
          createdAt: now,
          lastUsedAt: now,
          expiresAt: now + ADMIN_PERSISTENT_SESSION_TTL_MS
        };
        savePersistentAdminSessions_(props, profSessions);
      } finally {
        profLock.releaseLock();
      }
    } catch (profPersistErr) {
      console.error("Unable to persist professional session: " + profPersistErr);
    }
    return {
      status: "success",
      success: true,
      token: profToken,
      role: "professional",
      professionalId: prof.id,
      professionalName: prof.name,
      canViewOwnSummary: prof.canViewOwnSummary === true,
      persistent: true,
      expiresInSeconds: Math.floor(ADMIN_PERSISTENT_SESSION_TTL_MS / 1000)
    };
  }

  var configuredPassword = String(props.getProperty("ADMIN_PASSWORD") || "");
  if (!configuredPassword) {
    return { status: "error", success: false, message: "Configure ADMIN_PASSWORD nas Propriedades do Script do Google Apps Script antes de entrar no painel." };
  }
  if (!password || String(password) !== configuredPassword) {
    return { status: "error", success: false, message: "Senha administrativa incorreta." };
  }
  var token = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
  var pwFp = getAdminPasswordFingerprint_(props);

  try {
    CacheService.getScriptCache().put(
      "ADMIN_SESSION_" + token,
      JSON.stringify({ role: "owner", professionalId: "angelica", pwFp: pwFp || "" }),
      21600
    );
  } catch (cachePutErr) {}

  try {
    var lock = LockService.getScriptLock();
    lock.waitLock(5000);
    try {
      var sessions = loadPersistentAdminSessions_(props);
      sessions[hashAdminSessionValue_(token)] = {
        role: "owner",
        professionalId: "angelica",
        pwFp: pwFp,
        createdAt: now,
        lastUsedAt: now,
        expiresAt: now + ADMIN_PERSISTENT_SESSION_TTL_MS
      };
      savePersistentAdminSessions_(props, sessions);
    } finally {
      lock.releaseLock();
    }
  } catch (persistErr) {
    console.error("Unable to persist admin session: " + persistErr);
  }

  return {
    status: "success",
    success: true,
    token: token,
    role: "owner",
    professionalId: "angelica",
    professionalName: "Angélica do Carmo",
    canViewOwnSummary: true,
    persistent: true,
    expiresInSeconds: Math.floor(ADMIN_PERSISTENT_SESSION_TTL_MS / 1000)
  };
}

function revokeAdminSession(token) {
  var provided = String(token || "").trim();
  if (provided) {
    try {
      CacheService.getScriptCache().remove("ADMIN_SESSION_" + provided);
    } catch (cacheErr) {}
    try {
      var props = PropertiesService.getScriptProperties();
      var lock = LockService.getScriptLock();
      lock.waitLock(5000);
      try {
        var sessions = loadPersistentAdminSessions_(props);
        var tokenHash = hashAdminSessionValue_(provided);
        if (sessions[tokenHash]) {
          delete sessions[tokenHash];
          savePersistentAdminSessions_(props, sessions);
        }
      } finally {
        lock.releaseLock();
      }
    } catch (revokeErr) {
      console.error("Unable to revoke persistent admin session: " + revokeErr);
    }
  }
  return { status: "success", success: true };
}

function responseJSON(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getOfficialSheet() {
  try {
    var ss = SpreadsheetApp.openById(TARGET_SPREADSHEET_ID);
    return ss ? ss.getSheetByName("Agendamentos") : null;
  } catch (e) {
    return null;
  }
}

// Called only on explicit write paths after validation, never during reads.
function ensureOptionalBookingHeaders(sheet) {
  if (!sheet) throw new Error("Aba 'Agendamentos' não encontrada na planilha oficial.");
  var extensionHeaders = ["Local do Atendimento", "Endereço Domiciliar", "IDs Serviços Adicionais", "Pedido Personalizado", "ID Serviço Principal", "Data de Nascimento", "Forma de Pagamento", "Configuração de Recorrência"];
  for (var h = 0; h < extensionHeaders.length; h++) {
    var cell = sheet.getRange(1, 12 + h);
    if (!String(cell.getValue() || "").trim()) cell.setValue(extensionHeaders[h]);
  }
  // Additive Column V (22) stores optional admin package/discount JSON without touching
  // Columns T (20) and U (21), which are owned by CalendarFirstDurationSync.gs.
  var pricingHeaderCell = sheet.getRange(1, 22);
  if (!String(pricingHeaderCell.getValue() || "").trim()) {
    pricingHeaderCell.setValue("Ajuste Financeiro / Pacote");
  }
  // Additive Columns W (23) and X (24) store the assigned professional (blank = Angélica do Carmo).
  var profIdHeaderCell = sheet.getRange(1, 23);
  if (!String(profIdHeaderCell.getValue() || "").trim()) {
    profIdHeaderCell.setValue("Profissional ID");
  }
  var profNameHeaderCell = sheet.getRange(1, 24);
  if (!String(profNameHeaderCell.getValue() || "").trim()) {
    profNameHeaderCell.setValue("Profissional Nome");
  }
}

function hasFullNameWithSurname_(rawName) {
  var clean = String(rawName === null || rawName === undefined ? "" : rawName).replace(/\s+/g, " ").trim();
  if (!clean) return false;
  var connectors = { de: true, da: true, do: true, das: true, dos: true, e: true };
  var parts = clean.split(" ");
  var meaningful = 0;
  for (var i = 0; i < parts.length; i++) {
    var lettersOnly = parts[i].replace(/[^A-Za-zÀ-ÿ'-]/g, "");
    if (lettersOnly.length >= 2 && !connectors[lettersOnly.toLowerCase()]) {
      meaningful++;
    }
  }
  return meaningful >= 2;
}

function parsePricingAdjustmentJson_(rawValue) {
  var raw = String(rawValue === null || rawValue === undefined ? "" : rawValue).trim();
  if (!raw || raw.charAt(0) !== "{") return null;
  try {
    var parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    var customTotal = Number(parsed.customTotalPrice);
    var discountAmt = Number(parsed.discountAmount);
    var catalogTotal = Number(parsed.catalogTotalPrice);
    var hasValidCustom = isFinite(customTotal) && customTotal > 0;
    var hasValidDiscount = isFinite(discountAmt) && discountAmt > 0;
    if (!hasValidCustom && !hasValidDiscount) return null;
    return {
      customTotalPrice: hasValidCustom ? Math.round(customTotal * 100) / 100 : null,
      discountAmount: hasValidDiscount ? Math.round(discountAmt * 100) / 100 : 0,
      catalogTotalPrice: isFinite(catalogTotal) && catalogTotal > 0 ? Math.round(catalogTotal * 100) / 100 : null
    };
  } catch (e) {
    return null;
  }
}

function buildPricingAdjustmentJson_(catalogTotalPrice, customTotalPrice, discountAmount) {
  var safeCatalog = isFinite(Number(catalogTotalPrice)) && Number(catalogTotalPrice) > 0
    ? Math.round(Number(catalogTotalPrice) * 100) / 100
    : null;
  var safeCustom = isFinite(Number(customTotalPrice)) && Number(customTotalPrice) > 0
    ? Math.round(Number(customTotalPrice) * 100) / 100
    : null;
  var safeDiscount = isFinite(Number(discountAmount)) && Number(discountAmount) > 0
    ? Math.round(Number(discountAmount) * 100) / 100
    : 0;
  if (safeCustom === null && safeDiscount <= 0) return "";
  if (safeCustom === null && safeCatalog !== null && safeDiscount > 0) {
    safeCustom = Math.max(0.01, Math.round((safeCatalog - safeDiscount) * 100) / 100);
  }
  if (safeDiscount <= 0 && safeCatalog !== null && safeCustom !== null && safeCatalog > safeCustom) {
    safeDiscount = Math.round((safeCatalog - safeCustom) * 100) / 100;
  }
  if (safeCatalog !== null && safeCustom !== null && Math.abs(safeCatalog - safeCustom) <= 0.009 && safeDiscount <= 0) {
    return "";
  }
  return JSON.stringify({
    catalogTotalPrice: safeCatalog,
    customTotalPrice: safeCustom,
    discountAmount: safeDiscount
  });
}

/**
 * Normalizes tab names and category keys for strict comparison:
 * removes diacritics (NFC/NFD-safe), collapses and trims whitespace, and lowercases.
 */
function normalizeOfficialTabKey_(value) {
  return String(value === null || value === undefined ? "" : value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Centralized, strict official catalog tab resolver.
 * Matches only exact normalized names ("depilacao" or "servicos").
 * Never creates sheets automatically, never matches unrelated categories by approximation,
 * and stops with an explicit AMBIGUOUS_SHEETS error if multiple candidate tabs exist.
 */
function resolveOfficialCatalogSheet_(ss, targetKey) {
  if (!ss) {
    return {
      ok: false,
      sheet: null,
      candidates: [],
      errorCode: "SPREADSHEET_UNAVAILABLE",
      message: "Não foi possível abrir a planilha oficial de serviços."
    };
  }

  var normalizedTarget = normalizeOfficialTabKey_(targetKey);
  var expectedCanonical = normalizedTarget === "depilacao" ? "depilacao" : "servicos";
  var displayLabel = expectedCanonical === "depilacao"
    ? "'Depilação' ou 'Depilacao'"
    : "'Serviços' ou 'Servicos'";

  var matches = [];
  var matchedNames = [];
  if (typeof ss.getSheets === "function") {
    var allSheets = ss.getSheets() || [];
    for (var i = 0; i < allSheets.length; i++) {
      var candidate = allSheets[i];
      if (!candidate || typeof candidate.getName !== "function") continue;
      if (normalizeOfficialTabKey_(candidate.getName()) === expectedCanonical) {
        matches.push(candidate);
        matchedNames.push(String(candidate.getName() || ""));
      }
    }
  } else {
    var fallbackNames = expectedCanonical === "depilacao"
      ? ["Depilação", "Depilacao"]
      : ["Serviços", "Servicos"];
    for (var f = 0; f < fallbackNames.length; f++) {
      var fallbackSheet = ss.getSheetByName(fallbackNames[f]);
      if (fallbackSheet && matches.indexOf(fallbackSheet) === -1) {
        matches.push(fallbackSheet);
        matchedNames.push(typeof fallbackSheet.getName === "function" ? String(fallbackSheet.getName() || "") : fallbackNames[f]);
      }
    }
  }

  var candidateNames = matchedNames.slice();

  if (matches.length === 0) {
    return {
      ok: false,
      sheet: null,
      candidates: [],
      errorCode: "SHEET_NOT_FOUND",
      message: expectedCanonical === "depilacao"
        ? "Aba oficial 'Depilação' ou 'Depilacao' não encontrada na planilha."
        : "Aba oficial de serviços gerais ('Serviços' ou 'Servicos') não encontrada na planilha."
    };
  }

  if (matches.length > 1) {
    var ambiguityMessage = "Múltiplas abas candidatas encontradas para " + displayLabel +
      ": " + candidateNames.join(", ") +
      ". Revise a planilha oficial para manter apenas uma aba.";
    console.error("[OfficialSheetResolver] " + ambiguityMessage);
    return {
      ok: false,
      sheet: null,
      candidates: candidateNames,
      errorCode: "AMBIGUOUS_SHEETS",
      message: ambiguityMessage
    };
  }

  return {
    ok: true,
    sheet: matches[0],
    candidates: candidateNames,
    errorCode: "",
    message: ""
  };
}

/**
 * Resolves both official service catalogue tabs ("Serviços"/"Servicos" and "Depilação"/"Depilacao").
 * Fails closed if multiple candidate sheets exist for either category.
 */
function resolveOfficialServiceCatalogSheets_(ss) {
  if (!ss) {
    return {
      ok: false,
      sheets: [],
      general: null,
      depilation: null,
      candidates: [],
      errorCode: "SPREADSHEET_UNAVAILABLE",
      message: "Não foi possível abrir a planilha oficial de serviços."
    };
  }

  var general = resolveOfficialCatalogSheet_(ss, "servicos");
  if (general.errorCode === "AMBIGUOUS_SHEETS") {
    return {
      ok: false,
      sheets: [],
      general: general,
      depilation: null,
      candidates: general.candidates,
      errorCode: "AMBIGUOUS_SHEETS",
      message: general.message
    };
  }

  var depilation = resolveOfficialCatalogSheet_(ss, "depilacao");
  if (depilation.errorCode === "AMBIGUOUS_SHEETS") {
    return {
      ok: false,
      sheets: [],
      general: general,
      depilation: depilation,
      candidates: depilation.candidates,
      errorCode: "AMBIGUOUS_SHEETS",
      message: depilation.message
    };
  }

  var sheets = [];
  if (general.ok && general.sheet) sheets.push(general.sheet);
  if (depilation.ok && depilation.sheet) sheets.push(depilation.sheet);

  if (!sheets.length) {
    return {
      ok: false,
      sheets: [],
      general: general,
      depilation: depilation,
      candidates: [],
      errorCode: "SHEET_NOT_FOUND",
      message: "Nenhuma aba oficial de serviços encontrada. Verifique os nomes Serviços, Servicos, Depilação ou Depilacao."
    };
  }

  return {
    ok: true,
    sheets: sheets,
    general: general,
    depilation: depilation,
    candidates: sheets.map(function(sheet) { return String(sheet.getName() || ""); }),
    errorCode: "",
    message: ""
  };
}

function resolveServicesSheetForCategory_(category, ssOverride) {
  try {
    var ss = ssOverride || SpreadsheetApp.openById(TARGET_SPREADSHEET_ID);
    var targetKey = normalizeOfficialTabKey_(category) === "depilacao" ? "depilacao" : "servicos";
    return resolveOfficialCatalogSheet_(ss, targetKey);
  } catch (e) {
    console.error("[OfficialSheetResolver] Failed to open spreadsheet: " + e);
    return {
      ok: false,
      sheet: null,
      candidates: [],
      errorCode: "SPREADSHEET_UNAVAILABLE",
      message: "Não foi possível abrir a planilha oficial de serviços."
    };
  }
}

function getServicesSheets(ssOverride) {
  try {
    var ss = ssOverride || SpreadsheetApp.openById(TARGET_SPREADSHEET_ID);
    var resolved = resolveOfficialServiceCatalogSheets_(ss);
    return resolved.ok ? resolved.sheets : [];
  } catch (e) {
    return [];
  }
}

// Resolve the official sheet by service category so depilation services and their photos
// are persisted back to the same catalogue tab from which they are loaded.
function getServicesSheetForCategory(category) {
  var resolved = resolveServicesSheetForCategory_(category);
  return resolved.ok ? resolved.sheet : null;
}

// Legacy write paths continue targeting the main services tab only.
function getServicesSheet() {
  return getServicesSheetForCategory("alongamento") || getServicesSheets()[0] || null;
}


// Public, read-only service catalogue shared by GET and POST.
// Keep this action unauthenticated; admin/write actions remain protected.
var SERVICE_CATALOG_API_VERSION = "2026-11-29-canonical-addons-1";

// Authoritative server-side catalog for finishing add-ons.
// Single source of truth: prices, titles, duration (+30 min), active state, group eligibility,
// and legacy aliases are defined and validated strictly on the server and exposed via getServices (`addons`).
var FINISHING_ADDON_DURATION_MINUTES = 30;
var OFFICIAL_FINISHING_ADDONS = [
  {
    id: "adicional-esmaltacao-em-gel",
    title: "Esmaltação em Gel",
    price: 25,
    priceFormatted: "R$ 25,00",
    durationMinutes: FINISHING_ADDON_DURATION_MINUTES,
    active: true,
    eligibleGroups: ["alongamento", "gel"],
    legacyIds: ["addon-gel"]
  },
  {
    id: "adicional-esmaltacao-em-gel-decoracao",
    title: "Esmaltação em Gel + decoração simples (ex.: francesinha)",
    price: 30,
    priceFormatted: "R$ 30,00",
    durationMinutes: FINISHING_ADDON_DURATION_MINUTES,
    active: true,
    eligibleGroups: ["alongamento", "gel"],
    legacyIds: ["addon-gel-decoracao"]
  },
  {
    id: "adicional-esmaltacao-tradicional",
    title: "Esmaltação tradicional (esmalte comum)",
    price: 15,
    priceFormatted: "R$ 15,00",
    durationMinutes: FINISHING_ADDON_DURATION_MINUTES,
    active: true,
    eligibleGroups: ["alongamento", "gel"],
    legacyIds: ["addon-tradicional"]
  },
  {
    id: "adicional-baby-boomer",
    title: "Baby boomer",
    price: 30,
    priceFormatted: "R$ 30,00",
    durationMinutes: FINISHING_ADDON_DURATION_MINUTES,
    active: true,
    eligibleGroups: ["alongamento"],
    legacyIds: ["addon-baby-boomer"]
  },
  {
    id: "adicional-encapsulada",
    title: "Encapsulada",
    price: 30,
    priceFormatted: "R$ 30,00",
    durationMinutes: FINISHING_ADDON_DURATION_MINUTES,
    active: true,
    eligibleGroups: ["alongamento", "gel"],
    legacyIds: ["addon-encapsulada"]
  },
  {
    id: "adicional-cromado",
    title: "Cromado",
    price: 30,
    priceFormatted: "R$ 30,00",
    durationMinutes: FINISHING_ADDON_DURATION_MINUTES,
    active: true,
    eligibleGroups: ["alongamento", "gel"],
    legacyIds: ["addon-cromado"]
  },
  {
    id: "adicional-espelhado",
    title: "Espelhado",
    price: 30,
    priceFormatted: "R$ 30,00",
    durationMinutes: FINISHING_ADDON_DURATION_MINUTES,
    active: true,
    eligibleGroups: ["alongamento", "gel"],
    legacyIds: ["addon-espelhado"]
  },
  {
    id: "adicional-olho-de-gato",
    title: "Olho de gato",
    price: 30,
    priceFormatted: "R$ 30,00",
    durationMinutes: FINISHING_ADDON_DURATION_MINUTES,
    active: true,
    eligibleGroups: ["alongamento", "gel"],
    legacyIds: ["addon-olho-gato"]
  },
  {
    id: "adicional-degrade",
    title: "Degradê",
    price: 30,
    priceFormatted: "R$ 30,00",
    durationMinutes: FINISHING_ADDON_DURATION_MINUTES,
    active: true,
    eligibleGroups: ["alongamento", "gel"],
    legacyIds: ["addon-degrade"]
  },
  {
    id: "adicional-marmorizado",
    title: "Marmorizado",
    price: 30,
    priceFormatted: "R$ 30,00",
    durationMinutes: FINISHING_ADDON_DURATION_MINUTES,
    active: true,
    eligibleGroups: ["alongamento", "gel"],
    legacyIds: ["addon-marmorizado"]
  },
  {
    id: "adicional-holografico",
    title: "Holográfico",
    price: 30,
    priceFormatted: "R$ 30,00",
    durationMinutes: FINISHING_ADDON_DURATION_MINUTES,
    active: true,
    eligibleGroups: ["alongamento", "gel"],
    legacyIds: ["addon-holografico"]
  },
  {
    id: "adicional-reversa-3d",
    title: "Reversa 3D (R$ 40 por unidade)",
    price: 40,
    priceFormatted: "R$ 40,00",
    durationMinutes: FINISHING_ADDON_DURATION_MINUTES,
    active: true,
    eligibleGroups: ["alongamento"],
    legacyIds: ["addon-reversa-3d"]
  }
];

function resolveOfficialFinishingAddon_(rawId, allowInactive) {
  var key = String(rawId || "").trim().toLowerCase();
  if (!key) return null;
  for (var i = 0; i < OFFICIAL_FINISHING_ADDONS.length; i++) {
    var item = OFFICIAL_FINISHING_ADDONS[i];
    if (!item || !item.id) continue;
    var matchesCanonical = String(item.id).toLowerCase() === key;
    var matchesLegacy = Array.isArray(item.legacyIds) && item.legacyIds.some(function(alias) {
      return String(alias || "").trim().toLowerCase() === key;
    });
    if (!matchesCanonical && !matchesLegacy) continue;
    var isActive = item.active !== false;
    if (!allowInactive && !isActive) return null;
    return {
      id: item.id,
      title: item.title,
      price: Number(item.price),
      priceFormatted: item.priceFormatted || ("R$ " + Number(item.price).toFixed(2).replace(".", ",")),
      durationMinutes: Number(item.durationMinutes || FINISHING_ADDON_DURATION_MINUTES),
      active: isActive,
      eligibleGroups: Array.isArray(item.eligibleGroups) ? item.eligibleGroups.slice() : [],
      legacyIds: Array.isArray(item.legacyIds) ? item.legacyIds.slice() : [],
      isFinishingAddon: true
    };
  }
  return null;
}

function getOfficialFinishingAddons_(sheetServicesById) {
  var list = [];
  for (var i = 0; i < OFFICIAL_FINISHING_ADDONS.length; i++) {
    var base = OFFICIAL_FINISHING_ADDONS[i];
    if (!base || !base.id) continue;
    var override = sheetServicesById && sheetServicesById[String(base.id).toLowerCase()] ? sheetServicesById[String(base.id).toLowerCase()] : null;
    var isActive = override ? override.active !== false : base.active !== false;
    if (!isActive) continue;
    var price = override && isFinite(Number(override.price)) ? Number(override.price) : Number(base.price);
    var title = override && String(override.title || "").trim() ? String(override.title).trim() : base.title;
    var priceFormatted = override && String(override.priceFormatted || "").trim()
      ? String(override.priceFormatted).trim()
      : ("R$ " + price.toFixed(2).replace(".", ","));
    list.push({
      id: base.id,
      title: title,
      price: price,
      priceFormatted: priceFormatted,
      durationMinutes: Number(base.durationMinutes || FINISHING_ADDON_DURATION_MINUTES),
      active: true,
      eligibleGroups: Array.isArray(base.eligibleGroups) ? base.eligibleGroups.slice() : [],
      legacyIds: Array.isArray(base.legacyIds) ? base.legacyIds.slice() : []
    });
  }
  list.sort(function(a, b) {
    return String(a.title || "").localeCompare(String(b.title || ""), "pt-BR", { sensitivity: "base" });
  });
  return list;
}

function getServiceAddonGroup_(service) {
  if (!service) return null;
  var cat = String(service.category || "").toLowerCase().trim();
  var id = String(service.id || "").toLowerCase().trim();
  var title = String(service.title || "").toLowerCase().trim();
  var isDepilacao = cat === "depilacao" || id.indexOf("depilacao") === 0 || title.indexOf("depilação") >= 0 || title.indexOf("depilacao") >= 0;
  if (isDepilacao) return null;
  var isAlongamento = cat === "alongamento" || id.indexOf("alongamento") >= 0 || title.indexOf("alongamento") >= 0 || title.indexOf("fibra") >= 0;
  if (isAlongamento) return "alongamento";
  var isGel = cat === "gel" || cat === "unha-em-gel" || cat === "procedimentos-em-gel" || cat === "manutencao" ||
    cat === "esmaltacao" || cat === "banho-gel" || cat === "blindagem" ||
    id === "manutencao-fibra-vidro" || id === "esmaltacao-gel-premium" || id === "serv-1793851523054" ||
    id === "banho-em-gel" || id === "blindagem-homens-incolor" || id === "aplicacao-por-unha" ||
    title.indexOf("gel") >= 0 || title.indexOf("manutenção de crescimento") >= 0 ||
    title.indexOf("manutencao de crescimento") >= 0 || title.indexOf("blindagem") >= 0;
  return isGel ? "gel" : null;
}

function normalizeAdditionalServiceIdsForStorage_(rawList) {
  if (!Array.isArray(rawList)) return [];
  var result = [];
  var seenFinishing = {};
  for (var i = 0; i < rawList.length; i++) {
    var raw = String(rawList[i] || "").trim();
    if (!raw) continue;
    var addon = resolveOfficialFinishingAddon_(raw, true);
    if (addon) {
      var finishingKey = String(addon.id).toLowerCase();
      if (seenFinishing[finishingKey]) continue;
      seenFinishing[finishingKey] = true;
      result.push(addon.id);
      continue;
    }
    // Standalone catalog procedures may repeat (e.g., 2x Manicure e Pedicure Tradicional for mother + daughter).
    result.push(raw);
  }
  return result;
}

function parseOfficialCurrencyNumber_(value) {
  if (typeof value === "number") return isFinite(value) ? value : null;
  var raw = String(value === null || value === undefined ? "" : value).trim();
  if (!raw) return null;
  var cleaned = raw.replace(/^r\$\s*/i, "").replace(/\s+/g, "");
  if (!cleaned || !/^-?[\d.,]+$/.test(cleaned)) return null;
  var hasComma = cleaned.indexOf(",") >= 0;
  var hasDot = cleaned.indexOf(".") >= 0;
  if (hasComma && hasDot) {
    if (cleaned.lastIndexOf(",") > cleaned.lastIndexOf(".")) {
      cleaned = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      cleaned = cleaned.replace(/,/g, "");
    }
  } else if (hasComma) {
    cleaned = cleaned.replace(",", ".");
  }
  var parsed = Number(cleaned);
  return isFinite(parsed) ? parsed : null;
}

function formatOfficialBrlPrice_(amount) {
  var num = parseOfficialCurrencyNumber_(amount);
  if (num === null || !isFinite(num)) return "";
  return "R$ " + num.toFixed(2).replace(".", ",");
}

function parseSheetUpdatedAtMs_(value) {
  if (!value) return 0;
  if (value instanceof Date) {
    var t = value.getTime();
    return isNaN(t) ? 0 : t;
  }
  if (typeof value === "number" && isFinite(value)) {
    if (value > 100000000000) return value;
    return Math.round((value - 25569) * 86400 * 1000);
  }
  var parsed = new Date(value);
  var ms = parsed.getTime();
  return isNaN(ms) ? 0 : ms;
}

function isAuthoritativeCatalogTabMatch_(serviceId, category, isDepilationSheet) {
  var idNorm = String(serviceId || "").trim().toLowerCase();
  var catNorm = normalizeOfficialTabKey_(category);
  var expectsDepilation = catNorm === "depilacao" || idNorm.indexOf("depilacao") === 0;
  return expectsDepilation ? Boolean(isDepilationSheet) : !Boolean(isDepilationSheet);
}

function shouldPreferCatalogEntry_(existingMeta, candidateMeta) {
  if (!existingMeta) return true;
  if (!candidateMeta) return false;
  var existingMs = Number(existingMeta.updatedAtMs || 0);
  var candidateMs = Number(candidateMeta.updatedAtMs || 0);
  if (candidateMs !== existingMs) {
    return candidateMs > existingMs;
  }
  var existingAuth = Boolean(existingMeta.isAuthoritativeTab);
  var candidateAuth = Boolean(candidateMeta.isAuthoritativeTab);
  if (candidateAuth !== existingAuth) {
    return candidateAuth;
  }
  return false;
}

function getOfficialServicesCatalogueResponse() {
  try {
    var ss = SpreadsheetApp.openById(TARGET_SPREADSHEET_ID);
    if (!ss) {
      return { status: "error", code: "SPREADSHEET_UNAVAILABLE", message: "Não foi possível abrir a planilha oficial de serviços.", apiVersion: SERVICE_CATALOG_API_VERSION };
    }

    var catalogSheetsResolution = resolveOfficialServiceCatalogSheets_(ss);
    if (!catalogSheetsResolution.ok) {
      return {
        status: "error",
        code: catalogSheetsResolution.errorCode,
        candidates: catalogSheetsResolution.candidates,
        message: catalogSheetsResolution.message,
        apiVersion: SERVICE_CATALOG_API_VERSION,
        total: 0
      };
    }
    var serviceSheets = catalogSheetsResolution.sheets;

    var servicesList = [];
    var sheetServicesById = {};
    var seenServiceIndexById = {};
    var seenServiceMetaById = {};
    var skippedRows = 0;
    serviceSheets.forEach(function(servSheet) {
      var sRows = servSheet.getDataRange().getValues();
      var isDepilationSheet = normalizeOfficialTabKey_(servSheet.getName()) === "depilacao";
      for (var s = 1; s < sRows.length; s++) {
        var sRow = sRows[s];
        var sId = String(sRow[0] || "").trim();
        var sTitle = String(sRow[1] || "").trim();
        var sCategory = String(sRow[2] || "").trim();
        var category = isDepilationSheet ? "depilacao" : sCategory;
        var sPriceRaw = sRow[3];
        var parsedSheetPrice = parseOfficialCurrencyNumber_(sPriceRaw);
        var sDuration = String(sRow[5] || "").trim();
        var sActive = sRow[11] !== false && String(sRow[11]).toLowerCase() !== "false";
        var updatedAtMs = parseSheetUpdatedAtMs_(sRow[12]);
        var updatedAt = updatedAtMs > 0 ? new Date(updatedAtMs).toISOString() : "";
        var candidateMeta = {
          updatedAtMs: updatedAtMs,
          isAuthoritativeTab: isAuthoritativeCatalogTabMatch_(sId, category, isDepilationSheet)
        };
        var idKey = sId.toLowerCase();

        if (sId) {
          var existingAddonRef = sheetServicesById[idKey];
          if (!existingAddonRef || shouldPreferCatalogEntry_(existingAddonRef._meta, candidateMeta)) {
            sheetServicesById[idKey] = {
              id: sId,
              title: sTitle,
              price: parsedSheetPrice !== null ? parsedSheetPrice : Number(sPriceRaw),
              priceFormatted: parsedSheetPrice !== null ? formatOfficialBrlPrice_(parsedSheetPrice) : String(sRow[4] || ""),
              active: sActive,
              _meta: candidateMeta
            };
          }
        }

        // Sheet name is authoritative for Depilação; all other tabs require a category in column C.
        if (!sId || !sTitle || !category || parsedSheetPrice === null || !isFinite(parsedSheetPrice) || !sDuration) {
          skippedRows++;
          continue;
        }

        var specsVal = String(sRow[10] || "");
        var specsArr = specsVal ? specsVal.split(",").map(function(item) {
          return item.trim();
        }).filter(Boolean) : [];

        var serviceObj = {
          id: sId,
          title: sTitle,
          category: category,
          price: parsedSheetPrice,
          priceFormatted: formatOfficialBrlPrice_(parsedSheetPrice),
          duration: sDuration,
          badge: String(sRow[6] || ""),
          description: String(sRow[7] || ""),
          note: String(sRow[8] || ""),
          imageUrl: normalizeDriveImageUrl_(sRow[9]),
          specs: specsArr,
          active: sActive,
          updatedAt: updatedAt
        };

        if (seenServiceIndexById[idKey] !== undefined) {
          // Do not return duplicate IDs: booking validation identifies services by ID.
          // When a legacy duplicate exists across tabs, prefer the most recently updated
          // entry (or the authoritative tab on a tie) so edits never revert to stale prices.
          skippedRows++;
          if (shouldPreferCatalogEntry_(seenServiceMetaById[idKey], candidateMeta)) {
            servicesList[seenServiceIndexById[idKey]] = serviceObj;
            seenServiceMetaById[idKey] = candidateMeta;
          }
          continue;
        }

        seenServiceIndexById[idKey] = servicesList.length;
        seenServiceMetaById[idKey] = candidateMeta;
        servicesList.push(serviceObj);
      }
    });

    var officialAddons = getOfficialFinishingAddons_(sheetServicesById);

    return {
      status: "success",
      services: servicesList,
      addons: officialAddons,
      total: servicesList.length,
      addonsTotal: officialAddons.length,
      apiVersion: SERVICE_CATALOG_API_VERSION,
      diagnostics: {
        spreadsheetId: TARGET_SPREADSHEET_ID,
        sheetsRead: serviceSheets.map(function(sheet) { return sheet.getName(); }),
        depilationSheetFound: Boolean(catalogSheetsResolution.depilation && catalogSheetsResolution.depilation.ok),
        depilationSheetName: (catalogSheetsResolution.depilation && catalogSheetsResolution.depilation.ok && catalogSheetsResolution.depilation.sheet)
          ? catalogSheetsResolution.depilation.sheet.getName()
          : null,
        rowsSkipped: skippedRows,
        depilationServices: servicesList.filter(function(service) {
          return normalizeOfficialTabKey_(service.category) === "depilacao";
        }).length,
        depilationImages: servicesList.filter(function(service) {
          return normalizeOfficialTabKey_(service.category) === "depilacao" && !!String(service.imageUrl || "").trim();
        }).length
      }
    };
  } catch (error) {
    console.error("Official services catalogue read failed: " + error);
    return {
      status: "error",
      message: "Falha ao ler o catálogo oficial. Confirme o acesso do script à planilha e tente novamente.",
      apiVersion: SERVICE_CATALOG_API_VERSION
    };
  }
}

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isValidEmail(email) {
  if (!email || typeof email !== "string") return false;
  var trimmed = email.trim();
  if (trimmed.length < 5 || trimmed.length > 254) return false;
  var re = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
  return re.test(trimmed);
}

function timeToMinutes(value) {
  var match = String(value || "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  var hours = Number(match[1]), minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function parseDurationMinutes(value) {
  var text = String(value || "").toLowerCase().trim();
  if (!text) return null;
  var hoursMatch = text.match(/(\d+)\s*h(?:oras?|ou?rs?)?/i);
  var minutesMatch = text.match(/(?:h\s*|\b)?(\d+)\s*(?:minutos?|min|m\b)/i) || text.match(/h\s*(\d{1,2})\b/i);
  var pureMinutes = !hoursMatch && !minutesMatch ? text.match(/^(\d+)$/) : null;
  var total = (hoursMatch ? Number(hoursMatch[1]) * 60 : 0) +
    (minutesMatch ? Number(minutesMatch[1]) : (pureMinutes ? Number(pureMinutes[1]) : 0));
  return total > 0 && Number.isFinite(total) ? total : null;
}

function getServiceDurationMinutes(serviceId, serviceTitle) {
  try {
    var sheets = getServicesSheets();
    var trimmedId = String(serviceId || "").trim();
    var trimmedIdLower = trimmedId.toLowerCase();
    var trimmedTitleLower = String(serviceTitle || "").trim().toLowerCase();
    var firstSegmentLower = trimmedTitleLower.indexOf("+") >= 0
      ? String(serviceTitle || "").split(/\s*\+\s*/)[0].trim().toLowerCase()
      : "";
    var fallbackSegmentDuration = null;
    for (var sh = 0; sh < sheets.length; sh++) {
      var rows = sheets[sh].getDataRange().getValues();
      for (var i = 1; i < rows.length; i++) {
        var rowId = String(rows[i][0] || "").trim();
        var rowTitle = String(rows[i][1] || "").trim();
        var rowTitleLower = rowTitle.toLowerCase();
        var idMatches = trimmedId && (rowId === trimmedId || (trimmedIdLower === "blindagem" && rowId === "blindagem-homens-incolor"));
        var titleMatches = trimmedTitleLower && (rowTitleLower === trimmedTitleLower || (trimmedTitleLower === "blindagem" && (rowId === "blindagem-homens-incolor" || rowTitleLower.indexOf("blindagem") >= 0)));
        if (idMatches || titleMatches) return parseDurationMinutes(rows[i][5]);
        if (!trimmedId && firstSegmentLower && fallbackSegmentDuration === null && rowTitleLower === firstSegmentLower) {
          fallbackSegmentDuration = parseDurationMinutes(rows[i][5]);
        }
      }
    }
    if (fallbackSegmentDuration !== null) return fallbackSegmentDuration;
  } catch (e) {
    console.error("Unable to read service duration: " + e);
  }
  return null;
}

// Strict duration lookup resolves services across the official services and depilation tabs.
function getConfiguredServiceDurationMinutes(serviceId, serviceTitle) {
  try {
    var sheets = getServicesSheets();
    for (var sh = 0; sh < sheets.length; sh++) {
      var rows = sheets[sh].getDataRange().getValues();
      for (var i = 1; i < rows.length; i++) {
        var rowId = String(rows[i][0] || "").trim();
        var rowTitle = String(rows[i][1] || "").trim();
        var idMatches = serviceId && (rowId === String(serviceId).trim() || (String(serviceId).trim().toLowerCase() === "blindagem" && rowId === "blindagem-homens-incolor"));
        var titleMatches = serviceTitle && (rowTitle.toLowerCase() === String(serviceTitle).trim().toLowerCase() || (String(serviceTitle).trim().toLowerCase() === "blindagem" && (rowId === "blindagem-homens-incolor" || rowTitle.toLowerCase().indexOf("blindagem") >= 0)));
        if (!idMatches && !titleMatches) continue;
        if (rows[i][11] === false || String(rows[i][11]).toLowerCase() === "false") return null;
        return parseDurationMinutes(rows[i][5]);
      }
    }
  } catch (e) {
    console.error("Unable to validate official service duration: " + e);
  }
  return null;
}
function intervalsOverlap(startA, endA, startB, endB) {
  return startA < endB && startB < endA;
}

function parseBlockInterval(value) {
  var raw = String(value || "").trim();
  var match = raw.match(/^(\d{1,2}:\d{2})\s*(?:às|as|-)\s*(\d{1,2}:\d{2})$/i);
  if (match) {
    var start = timeToMinutes(match[1]), end = timeToMinutes(match[2]);
    return start !== null && end !== null && end > start ? { start: start, end: end } : null;
  }
  var singleMatch = raw.match(/^(\d{1,2}:\d{2})$/);
  if (singleMatch) {
    var singleStart = timeToMinutes(singleMatch[1]);
    return singleStart !== null ? { start: singleStart, end: singleStart + 30 } : null;
  }
  return null;
}

function getPublicScheduleData() {
  try {
    var data = getScheduleConfigData();
    return {
      status: "success",
      weeklySchedule: data.weeklySchedule || null,
      blocks: (data.blocks || []).filter(function(block) { return block && block.active !== false; })
    };
  } catch (err) {
    console.error("Unable to read public schedule config: " + err);
    return { status: "error", message: "Configuração da agenda indisponível." };
  }
}


/**
 * Google Calendar is the final source of truth for busy intervals.
 * The calendar ID is configurable; the verified studio calendar is the fallback.
 * Any read/permission failure is treated as unavailable (fail closed).
 */
function getBookingCalendarId_() {
  var props = PropertiesService.getScriptProperties();
  var calendarId = String(props.getProperty("GOOGLE_CALENDAR_ID") || "angelikm19@gmail.com").trim();
  if (!calendarId) throw new Error("GOOGLE_CALENDAR_ID não configurado.");
  return calendarId;
}

function getBookingCalendar_() {
  var calendarId = getBookingCalendarId_();
  var calendar = CalendarApp.getCalendarById(calendarId);
  if (!calendar) throw new Error("Calendário oficial indisponível: " + calendarId);
  return calendar;
}

function isCalendarEventBusy_(event) {
  // Studio policy: every event on the official calendar blocks availability,
  // including events marked transparent/free. Do not infer availability from
  // the event's transparency setting; only absence of an event is available.
  return true;
}

function hasAdvancedCalendarApi_() {
  return typeof Calendar !== "undefined" && Calendar.Events && typeof Calendar.Events.list === "function";
}

function addDaysToIsoDateKey_(dateKey, days) {
  var parts = String(dateKey || "").split("-").map(Number);
  var d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
  return d.getUTCFullYear() + "-" +
    ("0" + (d.getUTCMonth() + 1)).slice(-2) + "-" +
    ("0" + d.getUTCDate()).slice(-2);
}

function listCalendarEventsMinimal_(calendarId, timeMinIso, timeMaxIso) {
  var items = [];
  var pageToken = null;
  do {
    var params = {
      singleEvents: true,
      orderBy: "startTime",
      timeMin: timeMinIso,
      timeMax: timeMaxIso,
      maxResults: 2500,
      fields: "nextPageToken,items(id,status,start,end)"
    };
    if (pageToken) params.pageToken = pageToken;
    var response = Calendar.Events.list(calendarId, params);
    if (response && Array.isArray(response.items)) {
      items = items.concat(response.items);
    }
    pageToken = response && response.nextPageToken ? response.nextPageToken : null;
  } while (pageToken);
  return items;
}

function buildServiceDurationLookup_() {
  var byId = {};
  var byTitle = {};
  try {
    var sheets = getServicesSheets();
    for (var sh = 0; sh < sheets.length; sh++) {
      var rows = sheets[sh].getDataRange().getValues();
      for (var i = 1; i < rows.length; i++) {
        var rowId = String(rows[i][0] || "").trim();
        var rowTitle = String(rows[i][1] || "").trim();
        var mins = parseDurationMinutes(rows[i][5]);
        if (!mins) continue;
        if (rowId && !byId[rowId]) byId[rowId] = mins;
        if (rowTitle && !byTitle[rowTitle.toLowerCase()]) byTitle[rowTitle.toLowerCase()] = mins;
      }
    }
  } catch (e) {
    console.error("Unable to build service duration lookup: " + e);
  }
  return {
    resolve: function(serviceId, serviceTitle) {
      var idKey = String(serviceId || "").trim();
      var titleKey = String(serviceTitle || "").trim().toLowerCase();
      if (idKey) {
        if (byId[idKey]) return byId[idKey];
        if (idKey.toLowerCase() === "blindagem" && byId["blindagem-homens-incolor"]) {
          return byId["blindagem-homens-incolor"];
        }
      }
      if (titleKey) {
        if (byTitle[titleKey]) return byTitle[titleKey];
        if (titleKey === "blindagem") {
          if (byId["blindagem-homens-incolor"]) return byId["blindagem-homens-incolor"];
          var keys = Object.keys(byTitle);
          for (var k = 0; k < keys.length; k++) {
            if (keys[k].indexOf("blindagem") >= 0) return byTitle[keys[k]];
          }
        }
      }
      return null;
    }
  };
}

function getCalendarBusySlotsForPublic_() {
  var tz = STUDIO_TIMEZONE;
  var now = new Date();
  var rangeStartKey = Utilities.formatDate(now, tz, "yyyy-MM-dd");
  var rangeEndKey = addDaysToIsoDateKey_(rangeStartKey, 366);
  var rangeStart = new Date(rangeStartKey + "T00:00:00-03:00");
  var rangeEnd = new Date(rangeEndKey + "T00:00:00-03:00");
  var slots = [];
  var blockedDates = [];

  if (hasAdvancedCalendarApi_()) {
    var calendarId = getBookingCalendarId_();
    var items = listCalendarEventsMinimal_(calendarId, rangeStart.toISOString(), rangeEnd.toISOString());
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (!item || item.status === "cancelled" || !isCalendarEventBusy_(item)) continue;
      if (item.start && item.start.date) {
        var allDayStart = String(item.start.date).slice(0, 10);
        var allDayEnd = item.end && item.end.date ? String(item.end.date).slice(0, 10) : addDaysToIsoDateKey_(allDayStart, 1);
        var cursorKey = allDayStart < rangeStartKey ? rangeStartKey : allDayStart;
        var guard = 0;
        while (cursorKey < allDayEnd && cursorKey < rangeEndKey && guard < 400) {
          blockedDates.push(cursorKey);
          cursorKey = addDaysToIsoDateKey_(cursorKey, 1);
          guard++;
        }
        continue;
      }
      if (!item.start || !item.start.dateTime || !item.end || !item.end.dateTime) continue;
      var eventStart = new Date(item.start.dateTime);
      var eventEnd = new Date(item.end.dateTime);
      if (isNaN(eventStart.getTime()) || isNaN(eventEnd.getTime()) || eventEnd <= eventStart) continue;
      var clippedStart = new Date(Math.max(eventStart.getTime(), rangeStart.getTime()));
      var clippedEnd = new Date(Math.min(eventEnd.getTime(), rangeEnd.getTime()));
      if (clippedEnd <= clippedStart) continue;

      var startDateKey = Utilities.formatDate(clippedStart, tz, "yyyy-MM-dd");
      var endDateKey = Utilities.formatDate(new Date(clippedEnd.getTime() - 1), tz, "yyyy-MM-dd");
      if (startDateKey === endDateKey) {
        var sText = Utilities.formatDate(clippedStart, tz, "HH:mm");
        var eText = Utilities.formatDate(clippedEnd, tz, "HH:mm");
        if (eText === "00:00") eText = "23:59";
        if (sText === "00:00" && eText === "23:59") {
          blockedDates.push(startDateKey);
        } else if (sText !== eText) {
          slots.push({
            id: "gcal-busy-" + String(item.id || Utilities.getUuid()) + "-" + startDateKey,
            date: startDateKey,
            time: sText + " às " + eText,
            status: "bloqueado",
            serviceDuration: "30 min"
          });
        }
      } else {
        var dayKey = startDateKey;
        var dayGuard = 0;
        while (dayKey <= endDateKey && dayKey < rangeEndKey && dayGuard < 400) {
          if (dayKey === startDateKey) {
            var firstStart = Utilities.formatDate(clippedStart, tz, "HH:mm");
            if (firstStart === "00:00") {
              blockedDates.push(dayKey);
            } else {
              slots.push({
                id: "gcal-busy-" + String(item.id || Utilities.getUuid()) + "-" + dayKey,
                date: dayKey,
                time: firstStart + " às 23:59",
                status: "bloqueado",
                serviceDuration: "30 min"
              });
            }
          } else if (dayKey === endDateKey) {
            var lastEnd = Utilities.formatDate(clippedEnd, tz, "HH:mm");
            if (lastEnd === "00:00") {
              blockedDates.push(dayKey);
            } else {
              slots.push({
                id: "gcal-busy-" + String(item.id || Utilities.getUuid()) + "-" + dayKey,
                date: dayKey,
                time: "00:00 às " + lastEnd,
                status: "bloqueado",
                serviceDuration: "30 min"
              });
            }
          } else {
            blockedDates.push(dayKey);
          }
          dayKey = addDaysToIsoDateKey_(dayKey, 1);
          dayGuard++;
        }
      }
    }
    return { slots: slots, blockedDates: blockedDates };
  }

  var calendar = getBookingCalendar_();
  var events = calendar.getEvents(rangeStart, rangeEnd);
  events.forEach(function(event) {
    if (!isCalendarEventBusy_(event)) return;
    var eventStart = event.getStartTime();
    var eventEnd = event.getEndTime();
    if (!eventStart || !eventEnd || eventEnd <= eventStart) return;

    var dayCursor = new Date(Math.max(eventStart.getTime(), rangeStart.getTime()));
    dayCursor.setHours(0, 0, 0, 0);
    while (dayCursor < eventEnd && dayCursor < rangeEnd) {
      var nextDay = new Date(dayCursor.getTime());
      nextDay.setDate(nextDay.getDate() + 1);
      var dateKey = Utilities.formatDate(dayCursor, tz, "yyyy-MM-dd");
      if (event.isAllDayEvent && event.isAllDayEvent()) {
        blockedDates.push(dateKey);
      } else {
        var clippedStart = new Date(Math.max(eventStart.getTime(), dayCursor.getTime()));
        var clippedEnd = new Date(Math.min(eventEnd.getTime(), nextDay.getTime()));
        var startText = Utilities.formatDate(clippedStart, tz, "HH:mm");
        var endText = Utilities.formatDate(clippedEnd, tz, "HH:mm");
        if (startText !== endText) {
          slots.push({
            id: "gcal-busy-" + String(event.getId ? event.getId() : Utilities.getUuid()) + "-" + dateKey,
            date: dateKey,
            time: startText + " às " + endText,
            status: "bloqueado",
            serviceDuration: "30 min"
          });
        }
      }
      dayCursor = nextDay;
    }
  });

  return { slots: slots, blockedDates: blockedDates };
}

function validateAgainstGoogleCalendar(dateKey, timeKey, durationMinutes, professionalId) {
  var normProfId = normalizeProfessionalIdServer_(professionalId);
  if (normProfId !== "angelica") {
    // Angélica's official Google Calendar is exclusive to Angélica and never blocks Angelina or other professionals.
    var profProfile = resolveBookingProfessional_(normProfId);
    var customCalId = profProfile && profProfile.googleCalendarId ? String(profProfile.googleCalendarId).trim() : "";
    if (!customCalId) {
      return { allowed: true };
    }
  }
  try {
    var parts = String(dateKey || "").split("-");
    if (parts.length !== 3) return { allowed: false, message: "Data inválida para consultar o Google Agenda." };
    var normalizedDateKey = parts[0] + "-" + ("0" + Number(parts[1])).slice(-2) + "-" + ("0" + Number(parts[2])).slice(-2);
    var dayStart = new Date(normalizedDateKey + "T00:00:00-03:00");
    if (isNaN(dayStart.getTime())) return { allowed: false, message: "Data inválida para consultar o Google Agenda." };
    var nextDateKey = addDaysToIsoDateKey_(normalizedDateKey, 1);
    var dayEnd = new Date(nextDateKey + "T00:00:00-03:00");

    var startMinutes = timeToMinutes(timeKey);
    var duration = Number(durationMinutes);
    if (startMinutes === null || !duration || duration <= 0) {
      return { allowed: false, message: "Horário ou duração inválidos para validar a disponibilidade." };
    }
    var requestedStart = new Date(dayStart.getTime() + startMinutes * 60000);
    var requestedEnd = new Date(requestedStart.getTime() + duration * 60000);

    var targetCalendarId = normProfId === "angelica"
      ? getBookingCalendarId_()
      : String(resolveBookingProfessional_(normProfId).googleCalendarId || "").trim();

    if (hasAdvancedCalendarApi_()) {
      var items = listCalendarEventsMinimal_(targetCalendarId, dayStart.toISOString(), dayEnd.toISOString());
      for (var idx = 0; idx < items.length; idx++) {
        var item = items[idx];
        if (!item || item.status === "cancelled" || !isCalendarEventBusy_(item)) continue;
        if (item.start && item.start.date) {
          var startDate = String(item.start.date).slice(0, 10);
          var endDate = item.end && item.end.date ? String(item.end.date).slice(0, 10) : addDaysToIsoDateKey_(startDate, 1);
          if (startDate <= normalizedDateKey && normalizedDateKey < endDate) {
            return { allowed: false, message: "Esta data está bloqueada no Google Agenda. Escolha outro dia." };
          }
          continue;
        }
        if (!item.start || !item.start.dateTime || !item.end || !item.end.dateTime) continue;
        var itemStart = new Date(item.start.dateTime);
        var itemEnd = new Date(item.end.dateTime);
        if (isNaN(itemStart.getTime()) || isNaN(itemEnd.getTime())) continue;
        if (intervalsOverlap(
          requestedStart.getTime(), requestedEnd.getTime(),
          itemStart.getTime(), itemEnd.getTime()
        )) {
          return { allowed: false, message: "Este horário conflita com um compromisso ou bloqueio no Google Agenda. Escolha outro horário." };
        }
      }
      return { allowed: true };
    }

    var calendar = getBookingCalendar_();
    var events = calendar.getEvents(dayStart, dayEnd);
    for (var i = 0; i < events.length; i++) {
      var event = events[i];
      if (!isCalendarEventBusy_(event)) continue;
      var eventStart = event.getStartTime();
      var eventEnd = event.getEndTime();
      if (!eventStart || !eventEnd) continue;
      if (event.isAllDayEvent && event.isAllDayEvent()) {
        return { allowed: false, message: "Esta data está bloqueada no Google Agenda. Escolha outro dia." };
      }
      if (intervalsOverlap(
        requestedStart.getTime(), requestedEnd.getTime(),
        eventStart.getTime(), eventEnd.getTime()
      )) {
        return { allowed: false, message: "Este horário conflita com um compromisso ou bloqueio no Google Agenda. Escolha outro horário." };
      }
    }
    return { allowed: true };
  } catch (error) {
    console.error("Google Calendar availability validation failed: " + error);
    return { allowed: false, message: "Não foi possível confirmar a disponibilidade no Google Agenda. Tente novamente ou entre em contato com o atelier." };
  }
}

function buildScheduleBlockProfessionalMap_(blocksList) {
  var map = {};
  var blocks = Array.isArray(blocksList) ? blocksList : ((getScheduleConfigData().blocks) || []);
  for (var i = 0; i < blocks.length; i++) {
    var b = blocks[i];
    if (!b || !b.id) continue;
    map[String(b.id).trim().toLowerCase()] = normalizeProfessionalIdServer_(b.professionalId);
  }
  return map;
}

function resolveEffectiveRowProfessionalId_(row, scheduleBlockProfById) {
  var rowStatus = String(row[8] || "").trim().toLowerCase();
  var rowId = String(row[9] || "").trim().toLowerCase();
  if (rowStatus === "bloqueado" && rowId && scheduleBlockProfById && scheduleBlockProfById[rowId]) {
    return scheduleBlockProfById[rowId];
  }
  return normalizeProfessionalIdServer_(row[22]);
}

function getPublicAvailabilityData() {
  var sheet = getOfficialSheet();
  if (!sheet) return { status: "error", success: false, message: "Aba 'Agendamentos' não encontrada na planilha oficial." };

  var schedule = getPublicScheduleData();
  if (schedule.status !== "success") {
    return { status: "error", success: false, message: schedule.message || "Configuração da agenda indisponível." };
  }
  var scheduleBlocks = schedule.blocks || [];
  var scheduleBlockProfById = buildScheduleBlockProfessionalMap_(scheduleBlocks);

  var values = sheet.getDataRange().getValues();
  var durationLookup = buildServiceDurationLookup_();
  var slots = [];
  var blockedDates = [];
  var blockedDatesByProfessional = {};
  var pushBlockedDateForProf = function(profId, dKey) {
    var pKey = normalizeProfessionalIdServer_(profId);
    if (!blockedDatesByProfessional[pKey]) blockedDatesByProfessional[pKey] = [];
    if (blockedDatesByProfessional[pKey].indexOf(dKey) === -1) blockedDatesByProfessional[pKey].push(dKey);
    if (pKey === "angelica") blockedDates.push(dKey);
  };
  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    if (!row[5]) continue;
    var dateKey = normalizeBookingDate(row[5]);
    var timeKey = normalizeBookingTime(row[6]);
    var status = String(row[8] || "pendente_pix").trim();
    var rowProfId = resolveEffectiveRowProfessionalId_(row, scheduleBlockProfById);
    if (!dateKey) continue;
    if (status.toLowerCase() === "cancelado") continue;
    if (status.toLowerCase() === "bloqueado" && (!timeKey || timeKey.toLowerCase() === "dia inteiro")) {
      pushBlockedDateForProf(rowProfId, dateKey);
      continue;
    }
    if (!row[9] && !row[1]) continue;

    // Calendar-imported blocked rows already have their exact interval published
    // from Google Calendar below; avoid duplicating partial entries or emitting null durations.
    if (status.toLowerCase() === "bloqueado" && String(row[19] || "").trim()) {
      continue;
    }

    var mainDuration = durationLookup.resolve(String(row[15] || ""), String(row[4] || ""));
    var totalDuration = mainDuration || 0;
    try {
      var additionalIds = row[13] ? JSON.parse(String(row[13])) : [];
      if (Array.isArray(additionalIds)) {
        for (var aIdx = 0; aIdx < additionalIds.length; aIdx++) {
          var pubAddId = String(additionalIds[aIdx] || "").trim();
          var pubFinishingAddon = resolveOfficialFinishingAddon_(pubAddId, true);
          if (pubFinishingAddon) {
            totalDuration += Number(pubFinishingAddon.durationMinutes || FINISHING_ADDON_DURATION_MINUTES);
            continue;
          }
          var addDur = durationLookup.resolve(pubAddId, "");
          if (addDur) totalDuration += addDur;
        }
      }
    } catch (e) {}

    slots.push({
      id: String(row[9] || ("apt-sheet-" + i)),
      date: dateKey,
      time: timeKey,
      status: status,
      serviceDuration: totalDuration > 0 ? (totalDuration + " min") : "30 min",
      professionalId: rowProfId
    });
  }

  // Merge Google Calendar busy events into the same public availability feed (exclusive to Angélica).
  // Do not expose event titles/details; only publish occupied intervals.
  try {
    var calendarBusy = getCalendarBusySlotsForPublic_();
    var taggedCalendarSlots = (calendarBusy.slots || []).map(function(s) {
      return {
        id: s.id,
        date: s.date,
        time: s.time,
        status: s.status,
        serviceDuration: s.serviceDuration,
        professionalId: "angelica"
      };
    });
    slots = slots.concat(taggedCalendarSlots);
    (calendarBusy.blockedDates || []).forEach(function(dKey) {
      pushBlockedDateForProf("angelica", String(dKey));
    });
  } catch (calendarError) {
    console.error("Unable to read Google Calendar for public availability: " + calendarError);
    return { status: "error", success: false, message: "Não foi possível confirmar a disponibilidade no Google Agenda. Tente novamente mais tarde." };
  }

  scheduleBlocks.forEach(function(block) {
    if (block && block.active !== false && block.date) {
      var blockProfId = normalizeProfessionalIdServer_(block.professionalId);
      if (block.allDay === true) {
        pushBlockedDateForProf(blockProfId, String(block.date));
      } else if (block.startTime && block.endTime) {
        slots.push({
          id: String(block.id || ("block-" + block.date + "-" + block.startTime)),
          date: String(block.date),
          time: String(block.startTime) + " às " + String(block.endTime),
          status: "bloqueado",
          serviceDuration: "30 min",
          professionalId: blockProfId
        });
      }
    }
  });
  return {
    status: "success",
    success: true,
    slots: slots,
    blockedDates: Array.from(new Set(blockedDates)),
    blockedDatesByProfessional: blockedDatesByProfessional,
    scheduleBlocks: scheduleBlocks,
    weeklySchedule: schedule.weeklySchedule || null,
    professionals: getPublicProfessionalsList_(),
    updatedAt: new Date().toISOString()
  };
}

function validateAndNormalizeScheduleIntervals_(rawIntervals, contextLabel) {
  if (!Array.isArray(rawIntervals) || rawIntervals.length === 0) {
    throw new Error("Informe pelo menos um turno de atendimento para " + contextLabel + ".");
  }
  var parsed = [];
  for (var j = 0; j < rawIntervals.length; j++) {
    var interval = rawIntervals[j];
    var openTime = normalizeBookingTime(interval && interval.openTime);
    var closeTime = normalizeBookingTime(interval && interval.closeTime);
    if (!isValidBookingTime(openTime) || !isValidBookingTime(closeTime)) {
      throw new Error("Horários inválidos em " + contextLabel + ".");
    }
    var openMin = timeToMinutes(openTime);
    var closeMin = timeToMinutes(closeTime);
    if (openMin === null || closeMin === null || closeMin <= openMin) {
      throw new Error("O encerramento deve ser posterior à abertura em " + contextLabel + ".");
    }
    parsed.push({ openTime: openTime, closeTime: closeTime, _openMin: openMin, _closeMin: closeMin });
  }
  parsed.sort(function(a, b) { return a._openMin - b._openMin; });
  for (var k = 1; k < parsed.length; k++) {
    if (parsed[k]._openMin < parsed[k - 1]._closeMin) {
      throw new Error("Os turnos em " + contextLabel + " não podem se sobrepor.");
    }
  }
  return parsed.map(function(item) {
    return { openTime: item.openTime, closeTime: item.closeTime };
  });
}

function getDayScheduleIntervals_(dayConfig) {
  if (!dayConfig || dayConfig.open === false) return [];
  if (Array.isArray(dayConfig.intervals) && dayConfig.intervals.length > 0) {
    var valid = [];
    for (var i = 0; i < dayConfig.intervals.length; i++) {
      var item = dayConfig.intervals[i];
      var open = normalizeBookingTime(item && item.openTime);
      var close = normalizeBookingTime(item && item.closeTime);
      var openMin = timeToMinutes(open);
      var closeMin = timeToMinutes(close);
      if (openMin !== null && closeMin !== null && closeMin > openMin) {
        valid.push({ openTime: open, closeTime: close });
      }
    }
    if (valid.length > 0) return valid;
  }
  var fallbackOpen = normalizeBookingTime(dayConfig.openTime);
  var fallbackClose = normalizeBookingTime(dayConfig.closeTime);
  var fOpenMin = timeToMinutes(fallbackOpen);
  var fCloseMin = timeToMinutes(fallbackClose);
  if (fOpenMin !== null && fCloseMin !== null && fCloseMin > fOpenMin) {
    return [{ openTime: fallbackOpen, closeTime: fallbackClose }];
  }
  return [];
}

function doesSlotFitAnyInterval_(startMinutes, endMinutes, intervals) {
  if (!Array.isArray(intervals) || intervals.length === 0) return false;
  for (var i = 0; i < intervals.length; i++) {
    var oOpen = timeToMinutes(String(intervals[i].openTime || ""));
    var oClose = timeToMinutes(String(intervals[i].closeTime || ""));
    if (oOpen !== null && oClose !== null && startMinutes >= oOpen && endMinutes <= oClose) {
      return true;
    }
  }
  return false;
}

function findDateScheduleOverride_(weekly, dateKey) {
  if (!weekly || !Array.isArray(weekly.dateOverrides)) return null;
  var normalizedTarget = normalizeBookingDate(dateKey);
  if (!normalizedTarget) return null;
  for (var i = 0; i < weekly.dateOverrides.length; i++) {
    var entry = weekly.dateOverrides[i];
    if (!entry || typeof entry !== "object") continue;
    if (normalizeBookingDate(entry.date) === normalizedTarget) {
      return entry;
    }
  }
  return null;
}

function validateAndNormalizeDateOverrides_(rawOverrides) {
  if (rawOverrides === undefined || rawOverrides === null) return [];
  if (!Array.isArray(rawOverrides)) {
    throw new Error("A lista de datas especiais deve ser um array válido.");
  }
  var seenDates = {};
  var normalized = [];
  for (var i = 0; i < rawOverrides.length; i++) {
    var entry = rawOverrides[i];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error("Configuração inválida para data especial.");
    }
    var date = String(entry.date || "").trim();
    if (!isValidBookingDateKey(date)) {
      throw new Error("Data especial inválida: " + date + ". Use o formato AAAA-MM-DD.");
    }
    if (seenDates[date]) {
      throw new Error("Data especial duplicada: " + date + ".");
    }
    seenDates[date] = true;

    var isOpen = entry.isOpen === true || entry.open === true;
    var label = String(entry.label || "").trim().slice(0, 80);
    var intervals = [];

    if (isOpen) {
      var rawIntervals = Array.isArray(entry.intervals) ? entry.intervals : [];
      if (rawIntervals.length === 0) {
        throw new Error("Informe pelo menos um turno de atendimento para a data especial " + date + ".");
      }
      for (var j = 0; j < rawIntervals.length; j++) {
        var interval = rawIntervals[j];
        var openTime = normalizeBookingTime(interval && interval.openTime);
        var closeTime = normalizeBookingTime(interval && interval.closeTime);
        if (!isValidBookingTime(openTime) || !isValidBookingTime(closeTime)) {
          throw new Error("Horários inválidos na data especial " + date + ".");
        }
        var openMin = timeToMinutes(openTime);
        var closeMin = timeToMinutes(closeTime);
        if (openMin === null || closeMin === null || closeMin <= openMin) {
          throw new Error("O encerramento deve ser posterior à abertura na data especial " + date + ".");
        }
        intervals.push({ openTime: openTime, closeTime: closeTime, _openMin: openMin, _closeMin: closeMin });
      }
      intervals.sort(function(a, b) { return a._openMin - b._openMin; });
      for (var k = 1; k < intervals.length; k++) {
        if (intervals[k]._openMin < intervals[k - 1]._closeMin) {
          throw new Error("Os turnos da data especial " + date + " não podem se sobrepor.");
        }
      }
      intervals = intervals.map(function(item) {
        return { openTime: item.openTime, closeTime: item.closeTime };
      });
    }

    var record = {
      date: date,
      isOpen: isOpen,
      intervals: intervals
    };
    if (label) record.label = label;
    normalized.push(record);
  }

  normalized.sort(function(a, b) {
    return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0);
  });
  return normalized;
}

function resolveAdminBookingOverride_(data, e) {
  var wantsAdminOverride = Boolean(data && (data.adminOverride === true || data.adminOverride === "true"));
  if (!wantsAdminOverride) {
    return {
      requested: false,
      authorized: false,
      allowClientOverlap: false,
      error: null
    };
  }

  var tokenProvided = (data && (data.token || data.authToken || data.key)) ||
    (e && e.parameter && e.parameter.token) || "";
  var auth = validateAuthorization(tokenProvided);
  if (!auth || !auth.valid) {
    return {
      requested: true,
      authorized: false,
      allowClientOverlap: false,
      error: (auth && auth.error) || "Sessão administrativa expirada ou inválida. Faça login novamente no painel."
    };
  }

  return {
    requested: true,
    authorized: true,
    role: auth.role || "owner",
    professionalId: auth.professionalId || "angelica",
    allowClientOverlap: Boolean(data.allowClientOverlap === true || data.allowClientOverlap === "true"),
    error: null
  };
}

function validateAgainstSavedSchedule(dateKey, timeKey, durationMinutes, professionalId) {
  var config = getScheduleConfigData();
  var normProfId = normalizeProfessionalIdServer_(professionalId);
  var start = timeToMinutes(timeKey);
  if (start === null) return { allowed: false, message: "Horário inválido. Escolha outro horário." };
  // Only the actual procedure duration occupies the calendar.
  var duration = Number(durationMinutes);
  if (!duration || duration <= 0) {
    return { allowed: false, message: "A duração oficial do procedimento não está configurada na planilha oficial. Entre em contato com o atelier." };
  }
  var end = start + duration;
  var parts = dateKey.split("-");
  var date = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
  var dayNames = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  var dayName = dayNames[date.getUTCDay()];
  var dayKeysPt = ["dom", "seg", "ter", "qua", "qui", "sex", "sab"];
  var dayKeyPt = dayKeysPt[date.getUTCDay()];

  if (normProfId !== "angelica") {
    // Non-owner professionals (Angelina and Prof #3) use their own individual schedule & date overrides.
    var profProfile = resolveBookingProfessional_(normProfId);
    var profOverrides = profProfile && Array.isArray(profProfile.dateOverrides) ? profProfile.dateOverrides : [];
    var matchedProfOverride = null;
    for (var oi = 0; oi < profOverrides.length; oi++) {
      if (profOverrides[oi] && normalizeBookingDate(profOverrides[oi].date) === dateKey) {
        matchedProfOverride = profOverrides[oi];
        break;
      }
    }
    if (matchedProfOverride) {
      if (!(matchedProfOverride.isOpen === true || matchedProfOverride.open === true)) {
        return {
          allowed: false,
          message: (profProfile.name || "A profissional") + " não atende nesta data. Escolha outra data."
        };
      }
      var profOvIntervals = Array.isArray(matchedProfOverride.intervals) ? matchedProfOverride.intervals : [];
      if (!doesSlotFitAnyInterval_(start, end, profOvIntervals)) {
        return {
          allowed: false,
          message: "Este horário está fora do expediente especial de " + (profProfile.name || "desta profissional") + ". Escolha outro horário."
        };
      }
    } else if (profProfile && Array.isArray(profProfile.daySchedules) && profProfile.daySchedules.length > 0) {
      var profDay = null;
      for (var di = 0; di < profProfile.daySchedules.length; di++) {
        if (String(profProfile.daySchedules[di].dayKey || "").toLowerCase() === dayKeyPt) {
          profDay = profProfile.daySchedules[di];
          break;
        }
      }
      if (profDay) {
        if (profDay.isOpen === false) {
          return {
            allowed: false,
            message: (profProfile.name || "A profissional") + " não atende neste dia da semana. Escolha outra data."
          };
        }
        var profDayIntervals = Array.isArray(profDay.intervals) && profDay.intervals.length > 0
          ? profDay.intervals
          : [{ openTime: profDay.openTime, closeTime: profDay.closeTime }];
        if (!doesSlotFitAnyInterval_(start, end, profDayIntervals)) {
          return {
            allowed: false,
            message: "Este horário está fora do expediente de " + (profProfile.name || "desta profissional") + ". Escolha outro horário."
          };
        }
      }
    }
  } else {
    var weekly = config.weeklySchedule;

    // Date-specific overrides (holidays, closed dates, split-shift days) take precedence over weekday rules.
    var dateOverride = findDateScheduleOverride_(weekly, dateKey);
    if (dateOverride) {
      var overrideIsOpen = dateOverride.isOpen === true || dateOverride.open === true;
      if (!overrideIsOpen) {
        return {
          allowed: false,
          message: "O atelier não atende nesta data" + (dateOverride.label ? " (" + dateOverride.label + ")" : "") + ". Escolha outra data."
        };
      }
      var overrideIntervals = Array.isArray(dateOverride.intervals) ? dateOverride.intervals : [];
      if (!doesSlotFitAnyInterval_(start, end, overrideIntervals)) {
        return {
          allowed: false,
          message: "Este horário está fora do expediente especial configurado para esta data. Escolha outro horário."
        };
      }
    } else if (weekly && weekly[dayName]) {
      var day = weekly[dayName];
      if (day.open === false) return { allowed: false, message: "O atelier não atende neste dia. Escolha outra data." };
      if (day.open === true) {
        var dayIntervals = getDayScheduleIntervals_(day);
        if (!doesSlotFitAnyInterval_(start, end, dayIntervals)) {
          return { allowed: false, message: "Este horário está fora do expediente configurado. Escolha outro horário." };
        }
      }
    }

    if (!dateOverride && weekly && Array.isArray(weekly.slots)) {
      for (var si = 0; si < weekly.slots.length; si++) {
        var slot = weekly.slots[si];
        if (!slot || slot.active === false) continue;
        var slotStatus = String(slot.status || "").toLowerCase();
        if (["bloqueado", "autoclave", "almoco"].indexOf(slotStatus) === -1) continue;
        var slotStart = timeToMinutes(String(slot.time || ""));
        if (slotStart !== null && start < slotStart + 30 && end > slotStart) {
          return { allowed: false, message: "Este horário está bloqueado na configuração semanal. Escolha outro horário." };
        }
      }
    }
  }

  var blocks = config.blocks || [];
  for (var bi = 0; bi < blocks.length; bi++) {
    var block = blocks[bi];
    if (!block || block.active === false || String(block.date || "") !== dateKey) continue;
    var blockProfId = normalizeProfessionalIdServer_(block.professionalId);
    if (blockProfId !== normProfId) continue;
    if (block.allDay === true) return { allowed: false, message: "Esta data está bloqueada para atendimentos. Escolha outro dia." };
    var blockStart = timeToMinutes(String(block.startTime || ""));
    var blockEnd = timeToMinutes(String(block.endTime || ""));
    if (blockStart !== null && blockEnd !== null && start < blockEnd && end > blockStart) {
      return { allowed: false, message: "Este intervalo está bloqueado. Escolha outro horário." };
    }
  }
  return { allowed: true };
}

function normalizeWhatsAppPhone(value) {
  var digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 8 || digits.length === 9) digits = "5512" + digits;
  else if (digits.length === 10 || digits.length === 11) digits = "55" + digits;
  return { normalized: digits, valid: /^55\d{10,11}$/.test(digits) };
}

function formatWhatsAppBRL(value) {
  return Number(value || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function buildWhatsAppConfirmationText(data) {
  var appSettings = getAppSettingsData().settings || {};
    var configuredAddress = appSettings.STUDIO_ADDRESS && typeof appSettings.STUDIO_ADDRESS === "object" ? appSettings.STUDIO_ADDRESS : {};
    var addressFromSettings = String(configuredAddress.fullAddress || [configuredAddress.street, configuredAddress.number, configuredAddress.neighborhood, configuredAddress.city, configuredAddress.state].map(function(value) { return String(value || "").trim(); }).filter(Boolean).join(", "));
    var address = String(data.studioAddress || addressFromSettings);
  var price = String(data.servicePrice || "");
  var deposit = data.depositAmount !== undefined && data.depositAmount !== null && data.depositAmount !== ""
    ? "R$ " + formatWhatsAppBRL(data.depositAmount) : "";
  var paymentLabel = data.paymentMode === "pre_pagamento_100" ? "Pré-pagamento (100%)" : "Sinal (40%)";
  var rawDateText = String(data.date || "Hoje").trim();
  var isoDateMatch = rawDateText.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  var formattedDate = isoDateMatch ? (isoDateMatch[3] + "/" + isoDateMatch[2] + "/" + isoDateMatch[1]) : rawDateText;
  var custom = String(data.customTemplate || "").trim();
  if (custom) {
    return custom.replace(/{cliente}/g, String(data.clientName || ""))
      .replace(/{servico}/g, String(data.serviceTitle || "Procedimento"))
      .replace(/{data}/g, formattedDate)
      .replace(/{horario}/g, String(data.time || "Horário agendado"))
      .replace(/{valor}/g, price)
      .replace(/{endereco}/g, address)
      .replace(/{sinal}/g, deposit);
  }

  return "Olá, " + String(data.clientName || "") + "!\n\n" +
    "Seu agendamento está *confirmado!*\n\n" +
    "*Data:* " + formattedDate + "\n" +
    "*Horário:* " + String(data.time || "Horário agendado") + "\n" +
    "*Procedimento:* " + String(data.serviceTitle || "Procedimento") + "\n\n" +
    "*Valor podendo surgir alterações caso necessite adicionais.*\n\n" +
    "Até breve!\n\n" +
    "*Espaço Angelica do Carmo*\n" +
    "_Felicidade é fazer as unhas !_";
}

/**
 * Sends a Pushover Emergency Priority (priority=2) repeating alarm to the owner's iPhone
 * whenever a real new booking arrives. Repeats every `retry` seconds (default 30s) until
 * acknowledged on the iPhone. Reads secrets strictly from Script Properties:
 * - PUSHOVER_APP_TOKEN (required)
 * - PUSHOVER_USER_KEY (required)
 * - PUSHOVER_DEVICE (optional: target only the iPhone device name)
 * - PUSHOVER_SOUND (optional: default "siren")
 * - PUSHOVER_RETRY_SECONDS (optional: min 30, default 30)
 * - PUSHOVER_EXPIRE_SECONDS (optional: max 10800, default 3600)
 */
function sendPushoverNewBookingAlarm_(booking) {
  try {
    var props = PropertiesService.getScriptProperties();
    var appToken = String(props.getProperty("PUSHOVER_APP_TOKEN") || "").trim();
    var userKey = String(props.getProperty("PUSHOVER_USER_KEY") || "").trim();
    if (!appToken || !userKey) {
      return { configured: false, sent: false, skipped: true };
    }

    var device = String(props.getProperty("PUSHOVER_DEVICE") || "").trim();
    var sound = String(props.getProperty("PUSHOVER_SOUND") || "siren").trim() || "siren";
    var rawRetry = Number(props.getProperty("PUSHOVER_RETRY_SECONDS") || 30);
    var retrySeconds = isFinite(rawRetry) ? Math.max(30, Math.min(3600, Math.round(rawRetry))) : 30;
    var rawExpire = Number(props.getProperty("PUSHOVER_EXPIRE_SECONDS") || 3600);
    var expireSeconds = isFinite(rawExpire) ? Math.max(60, Math.min(10800, Math.round(rawExpire))) : 3600;

    var rawDate = String((booking && booking.date) || "").trim();
    var isoMatch = rawDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    var formattedDate = isoMatch ? (isoMatch[3] + "/" + isoMatch[2] + "/" + isoMatch[1]) : rawDate;

    var lines = [
      "Cliente: " + String((booking && booking.clientName) || "Nova cliente").trim(),
      "Procedimento: " + String((booking && booking.serviceTitle) || "Procedimento").trim(),
      "Data: " + formattedDate + " às " + String((booking && booking.time) || "").trim()
    ];
    if (booking && booking.clientPhone) {
      lines.push("Telefone: " + String(booking.clientPhone).trim());
    }
    if (booking && booking.depositFormatted) {
      lines.push("Sinal Pix: R$ " + String(booking.depositFormatted).trim());
    }

    var payload = {
      token: appToken,
      user: userKey,
      title: "🔔 Novo Agendamento — Espaço Angélica",
      message: lines.join("\n"),
      priority: "2",
      retry: String(retrySeconds),
      expire: String(expireSeconds),
      sound: sound,
      url: "https://espacoangelica.alansmsolutions.com/",
      url_title: "Abrir Painel Admin"
    };
    if (device) {
      payload.device = device;
    }

    var response = UrlFetchApp.fetch("https://api.pushover.net/1/messages.json", {
      method: "post",
      payload: payload,
      muteHttpExceptions: true
    });
    var statusCode = response.getResponseCode();
    var bodyText = response.getContentText() || "{}";
    var parsed = {};
    try { parsed = JSON.parse(bodyText); } catch (parseErr) {}

    if (statusCode >= 200 && statusCode < 300 && parsed.status === 1) {
      return {
        configured: true,
        sent: true,
        receipt: String(parsed.receipt || "")
      };
    }

    var apiErr = Array.isArray(parsed.errors) && parsed.errors.length
      ? parsed.errors.join("; ")
      : ("HTTP " + statusCode);
    console.error("Pushover booking alarm failed: " + apiErr);
    return { configured: true, sent: false, error: apiErr };
  } catch (err) {
    console.error("Pushover booking alarm error: " + String(err));
    return { configured: true, sent: false, error: String(err && (err.message || err) || "Erro desconhecido") };
  }
}

/**
 * Helper runnable directly from the Apps Script Editor to test the repeating iPhone alarm
 * after configuring PUSHOVER_APP_TOKEN and PUSHOVER_USER_KEY in Script Properties.
 */
function testPushoverIphoneAlarm() {
  var result = sendPushoverNewBookingAlarm_({
    clientName: "Teste de Alarme iPhone",
    clientPhone: "(12) 99999-9999",
    serviceTitle: "Alongamento em Fibra (Teste)",
    date: Utilities.formatDate(new Date(), "America/Sao_Paulo", "yyyy-MM-dd"),
    time: Utilities.formatDate(new Date(), "America/Sao_Paulo", "HH:mm"),
    depositFormatted: "40,00"
  });
  Logger.log(JSON.stringify(result));
  return result;
}

function getWhatsAppStatusData() {
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty("WHATSAPP_API_TOKEN") || props.getProperty("WHATSAPP_TOKEN") || props.getProperty("META_WA_TOKEN");
  var phoneId = props.getProperty("WHATSAPP_PHONE_NUMBER_ID") || props.getProperty("META_PHONE_NUMBER_ID");
  var businessId = props.getProperty("WHATSAPP_BUSINESS_ACCOUNT_ID");
  var version = props.getProperty("WHATSAPP_API_VERSION") || "v20.0";
  var configured = Boolean(token && phoneId);
  var logs = getWhatsAppLogsData();
  return {
    status: configured ? "configured" : "sandbox_simulation",
    mode: configured ? "Meta WhatsApp Cloud API (via Apps Script)" : "Modo manual/simulação — configure as chaves Meta nas Propriedades do Script",
    isConfigured: configured,
    phoneNumberIdConfigured: Boolean(phoneId),
    tokenConfigured: Boolean(token),
    businessAccountIdConfigured: Boolean(businessId),
    apiVersion: version,
    totalLogs: logs.length
  };
}

function getWhatsAppLogsData() {
  var ss = SpreadsheetApp.openById(TARGET_SPREADSHEET_ID);
  var sheet = ss.getSheetByName("Logs WhatsApp");
  if (!sheet || sheet.getLastRow() < 2) return [];
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, Math.min(10, sheet.getLastColumn())).getValues();
  return values.reverse().slice(0, 50).map(function(row) {
    return {
      id: String(row[0] || ""),
      recipientPhone: String(row[1] || ""),
      recipientName: String(row[2] || ""),
      appointmentId: String(row[3] || ""),
      serviceTitle: String(row[4] || ""),
      dateTime: String(row[5] || ""),
      status: String(row[6] || "failed"),
      timestamp: row[7] instanceof Date ? row[7].toISOString() : String(row[7] || ""),
      messageText: String(row[8] || ""),
      error: String(row[9] || "") || undefined
    };
  });
}

function saveWhatsAppLog(log) {
  var ss = SpreadsheetApp.openById(TARGET_SPREADSHEET_ID);
  var sheet = ss.getSheetByName("Logs WhatsApp");
  if (!sheet) {
    sheet = ss.insertSheet("Logs WhatsApp");
    sheet.getRange(1, 1, 1, 10).setValues([["ID", "Telefone", "Nome", "ID Agendamento", "Serviço", "Data/Hora", "Status", "Criado em", "Mensagem", "Erro"]]);
    sheet.setFrozenRows(1);
  }
  sheet.getRange(sheet.getLastRow() + 1, 1, 1, 10).setValues([[log.id, log.recipientPhone, log.recipientName, log.appointmentId || "", log.serviceTitle || "", log.dateTime || "", log.status, new Date(log.timestamp), log.messageText, log.error || ""]]);
}

function processWhatsAppConfirmation(data, forceSimulation) {
  if (!data.clientName || !data.clientPhone) {
    return { success: false, status: "failed", error: "Nome e telefone da cliente são obrigatórios para envio da confirmação." };
  }
  var phone = normalizeWhatsAppPhone(data.clientPhone);
  if (!phone.valid) return { success: false, status: "failed", error: "Número de telefone inválido para envio via WhatsApp." };

  var messageText = buildWhatsAppConfirmationText(data);
  var fallbackUrl = "https://wa.me/" + phone.normalized + "?text=" + encodeURIComponent(messageText);
  var isTest = forceSimulation || (String(data.appointmentId || "").indexOf("test-") === 0) ||
    String(data.depositStatus || "") === "teste_sistema" ||
    String(data.clientName || "").toLowerCase().indexOf("teste_sistema") >= 0;

  var props = PropertiesService.getScriptProperties();
  var apiToken = props.getProperty("WHATSAPP_API_TOKEN") || props.getProperty("WHATSAPP_TOKEN") || props.getProperty("META_WA_TOKEN");
  var phoneNumberId = props.getProperty("WHATSAPP_PHONE_NUMBER_ID") || props.getProperty("META_PHONE_NUMBER_ID");
  var apiVersion = props.getProperty("WHATSAPP_API_VERSION") || "v20.0";
  var log = {
    id: "wa-log-" + Utilities.getUuid(),
    recipientPhone: phone.normalized,
    recipientName: String(data.clientName),
    appointmentId: String(data.appointmentId || ""),
    serviceTitle: String(data.serviceTitle || ""),
    dateTime: String(data.date || "") + " às " + String(data.time || ""),
    status: "simulated",
    timestamp: new Date().toISOString(),
    messageText: messageText,
    error: ""
  };

  if (isTest) {
    return { success: true, status: "simulated", mode: "test_isolated", normalizedPhone: phone.normalized, previewText: messageText, fallbackUrl: fallbackUrl, message: "Teste isolado: nenhuma mensagem foi enviada nem gravada nos logs reais." };
  }

  if (apiToken && phoneNumberId) {
    try {
      var metaResponse = UrlFetchApp.fetch("https://graph.facebook.com/" + apiVersion + "/" + phoneNumberId + "/messages", {
        method: "post",
        contentType: "application/json",
        headers: { Authorization: "Bearer " + apiToken },
        payload: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: phone.normalized,
          type: "text",
          text: { preview_url: false, body: messageText }
        }),
        muteHttpExceptions: true
      });
      var metaText = metaResponse.getContentText();
      var metaData;
      try { metaData = JSON.parse(metaText); } catch (parseError) { metaData = { raw: metaText }; }
      if (metaResponse.getResponseCode() >= 200 && metaResponse.getResponseCode() < 300) {
        log.status = "sent";
        saveWhatsAppLog(log);
        return { success: true, status: "sent", normalizedPhone: phone.normalized, metaResponse: metaData, message: "Mensagem enviada via WhatsApp Business API.", log: log };
      }
      log.status = "failed";
      log.error = metaData && metaData.error && metaData.error.message ? metaData.error.message : "Erro retornado pela API do WhatsApp.";
      saveWhatsAppLog(log);
      return { success: false, status: "failed", error: log.error, normalizedPhone: phone.normalized, fallbackUrl: fallbackUrl, log: log };
    } catch (sendError) {
      log.status = "failed";
      log.error = String(sendError);
      saveWhatsAppLog(log);
      return { success: false, status: "failed", error: "Falha de comunicação com a API do WhatsApp.", fallbackUrl: fallbackUrl, log: log };
    }
  }

  log.status = "simulated";
  saveWhatsAppLog(log);
  return { success: true, status: "simulated", mode: "manual_fallback", normalizedPhone: phone.normalized, previewText: messageText, fallbackUrl: fallbackUrl, message: "WhatsApp API não configurada. A mensagem foi registrada como tentativa simulada; abra o link para enviar manualmente.", log: log };
}

function getAppSettingsData() {
  var ss = SpreadsheetApp.openById(TARGET_SPREADSHEET_ID);
  var sheet = ss.getSheetByName(SCHEDULE_CONFIG_SHEET) || ss.getSheetByName(LEGACY_SCHEDULE_CONFIG_SHEET);
  var settings = {};
  if (!sheet) return { status: "success", settings: settings };
  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][0] || "").trim() !== "APP_SETTING") continue;
    var key = String(values[i][1] || "").trim();
    var raw = String(values[i][2] || "");
    if (!key || !raw) continue;
    try { settings[key] = JSON.parse(raw); } catch (parseError) {
      console.error("Invalid APP_SETTING JSON for " + key);
    }
  }
  return { status: "success", settings: settings };
}

var MAX_PROFESSIONALS_SERVER = 3;

function normalizeProfessionalIdServer_(rawId) {
  var clean = String(rawId === null || rawId === undefined ? "" : rawId).trim().toLowerCase();
  return clean || "angelica";
}

function getDefaultProfessionalsServer_() {
  var defaultDays = [
    { dayKey: "seg", dayLabel: "Segunda-feira", isOpen: true, openTime: "09:00", closeTime: "19:00", intervals: [{ openTime: "09:00", closeTime: "19:00" }] },
    { dayKey: "ter", dayLabel: "Terça-feira", isOpen: true, openTime: "09:00", closeTime: "19:00", intervals: [{ openTime: "09:00", closeTime: "19:00" }] },
    { dayKey: "qua", dayLabel: "Quarta-feira", isOpen: true, openTime: "09:00", closeTime: "19:00", intervals: [{ openTime: "09:00", closeTime: "19:00" }] },
    { dayKey: "qui", dayLabel: "Quinta-feira", isOpen: true, openTime: "09:00", closeTime: "19:00", intervals: [{ openTime: "09:00", closeTime: "19:00" }] },
    { dayKey: "sex", dayLabel: "Sexta-feira", isOpen: true, openTime: "09:00", closeTime: "19:00", intervals: [{ openTime: "09:00", closeTime: "19:00" }] },
    { dayKey: "sab", dayLabel: "Sábado", isOpen: true, openTime: "09:00", closeTime: "18:00", intervals: [{ openTime: "09:00", closeTime: "18:00" }] },
    { dayKey: "dom", dayLabel: "Domingo", isOpen: false, openTime: "09:00", closeTime: "18:00", intervals: [] }
  ];
  return [
    {
      id: "angelica",
      name: "Angélica do Carmo",
      shortName: "Angélica",
      role: "Master Artist • Fundadora",
      avatarColor: "#D4AF37",
      isOwner: true,
      active: true,
      allServices: true,
      serviceIds: []
    },
    {
      id: "angelina",
      name: "Angelina",
      shortName: "Angelina",
      role: "Profissional do Espaço",
      avatarColor: "#B76E79",
      isOwner: false,
      active: true,
      allServices: true,
      serviceIds: [],
      daySchedules: defaultDays,
      dateOverrides: []
    }
  ];
}

function getProfessionalsListServer_() {
  var settings = getAppSettingsData().settings || {};
  var raw = settings.PROFESSIONALS_CONFIG;
  if (!Array.isArray(raw) || raw.length === 0) {
    return getDefaultProfessionalsServer_();
  }
  var normalized = [];
  var seen = {};
  var defaults = getDefaultProfessionalsServer_();
  normalized.push(defaults[0]);
  seen["angelica"] = true;

  for (var i = 0; i < raw.length; i++) {
    var item = raw[i];
    if (!item || typeof item !== "object") continue;
    var pid = normalizeProfessionalIdServer_(item.id);
    if (pid === "angelica") {
      normalized[0] = {
        id: "angelica",
        name: String(item.name || "Angélica do Carmo").trim() || "Angélica do Carmo",
        shortName: String(item.shortName || "Angélica").trim() || "Angélica",
        role: String(item.role || "Master Artist • Fundadora").trim() || "Master Artist • Fundadora",
        bio: String(item.bio || "").trim(),
        avatarColor: String(item.avatarColor || "#D4AF37").trim() || "#D4AF37",
        photoUrl: String(item.photoUrl || "").trim() || undefined,
        isOwner: true,
        active: true,
        allServices: item.allServices !== false,
        serviceIds: Array.isArray(item.serviceIds) ? item.serviceIds : []
      };
      continue;
    }
    if (seen[pid] || normalized.length >= MAX_PROFESSIONALS_SERVER) continue;
    var pName = String(item.name || "").trim();
    if (!pName) continue;
    seen[pid] = true;
    normalized.push({
      id: pid,
      name: pName,
      shortName: String(item.shortName || pName.split(/\s+/)[0] || pName).trim(),
      role: String(item.role || "Profissional do Espaço").trim() || "Profissional do Espaço",
      bio: String(item.bio || "").trim(),
      avatarColor: String(item.avatarColor || "#B76E79").trim(),
      photoUrl: String(item.photoUrl || "").trim() || undefined,
      isOwner: false,
      active: item.active !== false,
      allServices: item.allServices === true,
      serviceIds: Array.isArray(item.serviceIds) ? item.serviceIds : [],
      daySchedules: Array.isArray(item.daySchedules) ? item.daySchedules : defaults[1].daySchedules,
      dateOverrides: Array.isArray(item.dateOverrides) ? item.dateOverrides : [],
      googleCalendarId: String(item.googleCalendarId || "").trim() || undefined,
      accessPinHash: typeof item.accessPinHash === "string" && item.accessPinHash.trim() ? item.accessPinHash.trim() : undefined,
      hasAccessPin: Boolean(item.accessPinHash && String(item.accessPinHash).trim()),
      canViewOwnSummary: item.canViewOwnSummary === true
    });
  }
  return normalized;
}

function getPublicProfessionalsList_() {
  return getProfessionalsListServer_().map(function(p) {
    return {
      id: p.id,
      name: p.name,
      shortName: p.shortName,
      role: p.role,
      bio: p.bio || "",
      avatarColor: p.avatarColor,
      photoUrl: p.photoUrl || undefined,
      isOwner: p.isOwner === true,
      active: p.active !== false,
      allServices: p.allServices === true,
      serviceIds: Array.isArray(p.serviceIds) ? p.serviceIds : [],
      daySchedules: p.isOwner ? undefined : p.daySchedules,
      dateOverrides: p.isOwner ? undefined : p.dateOverrides
    };
  });
}

function getPublicProfessionalsData() {
  return {
    status: "success",
    professionals: getPublicProfessionalsList_(),
    maxProfessionals: MAX_PROFESSIONALS_SERVER
  };
}

function resolveBookingProfessional_(rawProfId) {
  var pid = normalizeProfessionalIdServer_(rawProfId);
  var list = getProfessionalsListServer_();
  for (var i = 0; i < list.length; i++) {
    if (normalizeProfessionalIdServer_(list[i].id) === pid) return list[i];
  }
  return null;
}

function saveAppSetting(settingKey, value) {
  var key = String(settingKey || "").trim();
  var allowed = ["STUDIO_ADDRESS", "BLACKLIST", "WHATSAPP_CONFIG", "PAYMENT_CONFIG", "PROFESSIONALS_CONFIG"];
  if (allowed.indexOf(key) === -1) {
    return { status: "error", saved: false, message: "Tipo de configuração não permitido." };
  }
  if (value === undefined) {
    return { status: "error", saved: false, message: "Valor da configuração ausente." };
  }
  if (key === "PROFESSIONALS_CONFIG") {
    if (!Array.isArray(value) || value.length === 0 || value.length > MAX_PROFESSIONALS_SERVER) {
      return {
        status: "error",
        saved: false,
        message: "O limite máximo é de " + MAX_PROFESSIONALS_SERVER + " profissionais no total (incluindo a Angélica)."
      };
    }
    var hasOwner = value.some(function(p) { return p && normalizeProfessionalIdServer_(p.id) === "angelica"; });
    if (!hasOwner) {
      return {
        status: "error",
        saved: false,
        message: "O perfil oficial da Angélica do Carmo não pode ser removido."
      };
    }
    var existingById = {};
    var existingList = getProfessionalsListServer_();
    for (var exIdx = 0; exIdx < existingList.length; exIdx++) {
      existingById[normalizeProfessionalIdServer_(existingList[exIdx].id)] = existingList[exIdx];
    }
    value = value.map(function(profItem) {
      if (!profItem || typeof profItem !== "object") return profItem;
      var copy = JSON.parse(JSON.stringify(profItem));
      var pid = normalizeProfessionalIdServer_(copy.id);
      var prevProf = existingById[pid];
      var incomingPin = typeof copy.accessPin === "string" ? copy.accessPin.trim() : "";
      delete copy.accessPin;
      if (pid === "angelica") {
        delete copy.accessPinHash;
        delete copy.hasAccessPin;
        delete copy.canViewOwnSummary;
        return copy;
      }
      if (copy.clearAccessPin === true) {
        delete copy.accessPinHash;
        copy.hasAccessPin = false;
      } else if (incomingPin) {
        copy.accessPinHash = hashAdminSessionValue_(incomingPin);
        copy.hasAccessPin = true;
      } else if (prevProf && prevProf.accessPinHash) {
        copy.accessPinHash = prevProf.accessPinHash;
        copy.hasAccessPin = true;
      } else {
        delete copy.accessPinHash;
        copy.hasAccessPin = false;
      }
      delete copy.clearAccessPin;
      copy.canViewOwnSummary = copy.canViewOwnSummary === true;
      return copy;
    });
  }
  var serialized;
  try { serialized = JSON.stringify(value); } catch (serializeError) {
    return { status: "error", saved: false, message: "Configuração inválida para serialização." };
  }
  var sheet = getOrCreateScheduleConfigSheet();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var rows = sheet.getDataRange().getValues();
    for (var i = 1; i < rows.length; i++) {
      if (String(rows[i][0] || "").trim() === "APP_SETTING" && String(rows[i][1] || "").trim() === key) {
        sheet.getRange(i + 1, 1, 1, 4).setValues([["APP_SETTING", key, serialized, new Date()]]);
        return { status: "success", saved: true, settingKey: key };
      }
    }
    sheet.getRange(sheet.getLastRow() + 1, 1, 1, 4).setValues([["APP_SETTING", key, serialized, new Date()]]);
    return { status: "success", saved: true, settingKey: key };
  } finally {
    lock.releaseLock();
  }
}

function getPublicStudioAddressData() {
  var data = getAppSettingsData();
  return { status: "success", address: data.settings && data.settings.STUDIO_ADDRESS ? data.settings.STUDIO_ADDRESS : null };
}

function normalizeBirthDateToISO(val) {
  if (!val) return "";
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return "";
    try {
      if (typeof Utilities !== "undefined" && Utilities.formatDate) {
        return Utilities.formatDate(val, Session.getScriptTimeZone() || "America/Sao_Paulo", "yyyy-MM-dd");
      }
    } catch (e) {}
    var y = val.getFullYear();
    var m = val.getMonth() + 1;
    var d = val.getDate();
    return y + "-" + (m < 10 ? "0" + m : m) + "-" + (d < 10 ? "0" + d : d);
  }
  var str = String(val).trim();
  if (!str) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return str;
  }
  var isoMatch = str.match(/^(\d{4}-\d{2}-\d{2})T/);
  if (isoMatch) {
    return isoMatch[1];
  }
  var brMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (brMatch) {
    var d = parseInt(brMatch[1], 10);
    var m = parseInt(brMatch[2], 10);
    var y = brMatch[3];
    return y + "-" + (m < 10 ? "0" + m : m) + "-" + (d < 10 ? "0" + d : d);
  }
  var parsed = new Date(str);
  if (parsed instanceof Date && !isNaN(parsed.getTime())) {
    try {
      if (typeof Utilities !== "undefined" && Utilities.formatDate) {
        return Utilities.formatDate(parsed, Session.getScriptTimeZone() || "America/Sao_Paulo", "yyyy-MM-dd");
      }
    } catch (e) {}
    var y = parsed.getFullYear();
    var m = parsed.getMonth() + 1;
    var d = parsed.getDate();
    return y + "-" + (m < 10 ? "0" + m : m) + "-" + (d < 10 ? "0" + d : d);
  }
  return "";
}

function phonesMatch(phoneA, phoneB) {
  var a = normalizeClientPhoneKey(phoneA);
  var b = normalizeClientPhoneKey(phoneB);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 10 && b.length >= 10 && a.substring(0, 2) === b.substring(0, 2) && a.slice(-8) === b.slice(-8)) {
    return true;
  }
  if ((a.length === 8 || a.length === 9) && (b.length === 10 || b.length === 11) && b.slice(-8) === a.slice(-8)) {
    return true;
  }
  if ((b.length === 8 || b.length === 9) && (a.length === 10 || a.length === 11) && a.slice(-8) === b.slice(-8)) {
    return true;
  }
  return false;
}

function lookupPublicClientByPhone(phoneValue) {
  var phoneKey = normalizeClientPhoneKey(phoneValue);
  if (phoneKey.length < 8 || phoneKey.length > 15) {
    return { status: "error", message: "Informe um telefone válido com DDD." };
  }

  var foundName = "";
  var foundEmail = "";
  var foundBirthDate = "";

  // 1. Fonte oficial da data de nascimento: aba 'Agendamentos', Coluna Q (índice 16)
  var sheet = getOfficialSheet();
  if (sheet) {
    var rows = sheet.getDataRange().getValues();
    // Percorrer da reserva mais recente para a mais antiga para obter dados mais recentes
    for (var i = rows.length - 1; i >= 1; i--) {
      var row = rows[i];
      if (!phonesMatch(row[2], phoneKey)) continue;
      if (String(row[8] || "").toLowerCase() === "bloqueado") continue;

      var rowName = String(row[1] || "").trim();
      var rowEmail = String(row[3] || "").trim();
      var rawBirth = row[16];
      var rowBirthDate = normalizeBirthDateToISO(rawBirth);

      if (!foundName && rowName) {
        foundName = rowName;
      }
      if (!foundEmail && rowEmail && isValidEmail(rowEmail)) {
        foundEmail = rowEmail;
      }
      if (!foundBirthDate && rowBirthDate) {
        foundBirthDate = rowBirthDate;
      }

      // Se já localizou todos os dados (nome, email e data de nascimento na Coluna Q), encerra busca
      if (foundName && foundEmail && foundBirthDate) {
        break;
      }
    }
  }

  // 2. Consulta complementar na aba 'Perfis de Clientes' se algum campo ainda estiver ausente
  if (!foundName || !foundBirthDate || !foundEmail) {
    try {
      var ss = SpreadsheetApp.openById(TARGET_SPREADSHEET_ID);
      var clientSheet = ss ? ss.getSheetByName("Perfis de Clientes") : null;
      if (clientSheet) {
        var cRows = clientSheet.getDataRange().getValues();
        for (var c = 1; c < cRows.length; c++) {
          if (phonesMatch(cRows[c][1], phoneKey)) {
            try {
              var prof = JSON.parse(cRows[c][2]);
              if (prof && typeof prof === "object") {
                if (!foundName && prof.name) foundName = String(prof.name).trim();
                if (!foundEmail && prof.email && isValidEmail(prof.email)) foundEmail = String(prof.email).trim();
                if (!foundBirthDate && prof.birthDate) {
                  var profBirth = normalizeBirthDateToISO(prof.birthDate);
                  if (profBirth) foundBirthDate = profBirth;
                }
              }
            } catch (jsonErr) {}
            if (foundName && foundBirthDate && foundEmail) break;
          }
        }
      }
    } catch (e) {}
  }

  if (foundName || foundBirthDate) {
    var isComplete = Boolean(foundName && foundBirthDate);
    return {
      status: "success",
      found: true,
      isComplete: isComplete,
      clientName: foundName,
      clientEmail: foundEmail,
      clientBirthDate: foundBirthDate
    };
  }

  return {
    status: "success",
    found: false,
    isComplete: false,
    clientName: "",
    clientEmail: "",
    clientBirthDate: ""
  };
}

/**
 * Consulta pública segura de "Meus Agendamentos" pelo WhatsApp da cliente.
 * Retorna apenas os agendamentos ativos (hoje e futuros) pertencentes exatamente ao telefone informado,
 * sem expor dados de terceiros, anamnese ou observações privadas.
 */
function lookupPublicAppointmentsByPhone(phoneValue) {
  var phoneKey = normalizeClientPhoneKey(phoneValue);
  if (phoneKey.length < 8 || phoneKey.length > 15) {
    return { status: "error", success: false, message: "Informe um número de WhatsApp válido com DDD." };
  }

  var sheet = getOfficialSheet();
  if (!sheet) {
    return { status: "error", success: false, message: "Agenda oficial indisponível no momento." };
  }

  var rows = sheet.getDataRange().getValues();
  var todayIso = Utilities.formatDate(new Date(), STUDIO_TIMEZONE, "yyyy-MM-dd");
  var results = [];
  var resolvedName = "";

  for (var i = 1; i < rows.length; i++) {
    var row = rows[i];
    if (!phonesMatch(row[2], phoneKey)) continue;

    var rawStatus = String(row[8] || "pendente_pix").trim().toLowerCase();
    if (rawStatus === "bloqueado" || rawStatus === "cancelado" || rawStatus === "teste_sistema") continue;

    var dateIso = normalizeBookingDate(row[5]);
    if (!dateIso || dateIso < todayIso) continue;

    var timeStr = normalizeBookingTime(row[6]);
    var clientName = String(row[1] || "").trim();
    if (!resolvedName && clientName) resolvedName = clientName;

    var serviceId = String(row[15] || "").trim();
    var serviceTitle = String(row[4] || "").trim();
    var addServiceIds = [];
    try {
      addServiceIds = row[13] ? JSON.parse(String(row[13])) : [];
      if (!Array.isArray(addServiceIds)) addServiceIds = [];
    } catch (e) {
      addServiceIds = [];
    }

    var totalDur = 0;
    try {
      var mainDur = serviceId
        ? getServiceDurationMinutes(serviceId, "")
        : getServiceDurationMinutes("", serviceTitle);
      if (mainDur && mainDur > 0) totalDur += mainDur;
      for (var ai = 0; ai < addServiceIds.length; ai++) {
        var addId = String(addServiceIds[ai] || "").trim();
        var finishingAddon = resolveOfficialFinishingAddon_(addId, true);
        if (finishingAddon) {
          totalDur += Number(finishingAddon.durationMinutes || FINISHING_ADDON_DURATION_MINUTES);
        } else {
          var addDur = getServiceDurationMinutes(addId, "");
          if (addDur && addDur > 0) totalDur += addDur;
        }
      }
    } catch (durErr) {}

    var dateParts = dateIso.split("-");
    var dateBR = dateParts.length === 3 ? (dateParts[2] + "/" + dateParts[1] + "/" + dateParts[0]) : dateIso;
    var depositAmount = Number(row[7] || 0);
    var depositStatus = (rawStatus === "confirmado" || rawStatus === "concluido") ? "liquidado" : "pendente";

    results.push({
      id: String(row[9] || ("apt-sheet-" + i)),
      clientName: clientName,
      clientPhone: String(row[2] || "").trim(),
      serviceId: serviceId || undefined,
      additionalServiceIds: addServiceIds,
      serviceTitle: serviceTitle,
      serviceDuration: totalDur > 0 ? (totalDur + " min") : "",
      date: dateBR,
      dateIso: dateIso,
      time: timeStr || String(row[6] || "").trim(),
      status: rawStatus || "pendente_pix",
      depositAmount: isFinite(depositAmount) ? depositAmount : 0,
      depositStatus: depositStatus
    });
  }

  results.sort(function(a, b) {
    var dCmp = String(a.dateIso || "").localeCompare(String(b.dateIso || ""));
    if (dCmp !== 0) return dCmp;
    return String(a.time || "").localeCompare(String(b.time || ""));
  });

  return {
    status: "success",
    success: true,
    found: results.length > 0,
    clientName: resolvedName,
    appointments: results
  };
}

function normalizeClientPhoneKey(value) {
  var digits = String(value || "").replace(/\D/g, "");
  // Trata prefixo internacional brasileiro +55
  if (digits.indexOf("55") === 0 && (digits.length === 12 || digits.length === 13)) {
    digits = digits.substring(2);
  }
  // Trata prefixo de discagem com zero inicial (ex: 011...)
  if (digits.indexOf("0") === 0 && (digits.length === 11 || digits.length === 12)) {
    digits = digits.substring(1);
  }
  return digits;
}

function getOrCreateClientsSheet() {
  var ss = SpreadsheetApp.openById(TARGET_SPREADSHEET_ID);
  var sheet = ss.getSheetByName("Perfis de Clientes");
  if (!sheet) {
    sheet = ss.insertSheet("Perfis de Clientes");
    sheet.getRange(1, 1, 1, 4).setValues([["ID", "Telefone Normalizado", "Perfil JSON", "Atualizado em"]]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function getOrCreateAnamneseLogSheet_() {
  var ss = SpreadsheetApp.openById(TARGET_SPREADSHEET_ID);
  var sheet = ss.getSheetByName("Fichas de Anamnese");
  if (!sheet) {
    sheet = ss.insertSheet("Fichas de Anamnese");
    sheet.getRange(1, 1, 1, 10).setValues([[
      "Atualizado em", "ID Cliente", "Nome da Cliente", "Telefone",
      "Tipo", "Origem", "Assinada", "Procedimento / Áreas", "Observações Adicionais", "Alertas Clínicos"
    ]]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function mergeAnamneseObjects_(primary, secondary) {
  var p = primary && typeof primary === "object" && !Array.isArray(primary) ? primary : null;
  var s = secondary && typeof secondary === "object" && !Array.isArray(secondary) ? secondary : null;
  if (!p && !s) return undefined;
  var pickRecord = function(a, b) {
    if (a && !b) return a;
    if (!a && b) return b;
    if (!a && !b) return undefined;
    var aTime = String(a.updatedAt || a.assinadoEm || "");
    var bTime = String(b.updatedAt || b.assinadoEm || "");
    if (bTime && (!aTime || bTime > aTime)) return b;
    return a;
  };
  var gel = pickRecord(p && p.gel, s && s.gel);
  var dep = pickRecord(p && p.depilacao, s && s.depilacao);
  if (!gel && !dep) return undefined;
  var out = {};
  if (gel) out.gel = gel;
  if (dep) out.depilacao = dep;
  return out;
}

function mergeClientProfilesServer_(primary, secondary) {
  var p = primary && typeof primary === "object" && !Array.isArray(primary) ? primary : {};
  var s = secondary && typeof secondary === "object" && !Array.isArray(secondary) ? secondary : {};
  var merged = {};
  Object.keys(s).forEach(function(k) { merged[k] = s[k]; });
  Object.keys(p).forEach(function(k) {
    if (p[k] !== undefined && p[k] !== null && p[k] !== "") {
      merged[k] = p[k];
    } else if (merged[k] === undefined) {
      merged[k] = p[k];
    }
  });
  var mergedAnamnese = mergeAnamneseObjects_(p.anamnese, s.anamnese);
  if (mergedAnamnese) merged.anamnese = mergedAnamnese;
  else delete merged.anamnese;
  return merged;
}

function summarizeAnamneseAlertsServer_(type, form) {
  if (!form || typeof form !== "object") return "";
  var alerts = [];
  if (type === "gel") {
    if (form.gestanteOuLactante === "sim") alerts.push("Gestante/Lactante");
    if (form.diabetes === "sim") alerts.push("Diabetes");
    if (form.alergiaProdutosQuimicos === "sim") alerts.push("Alergia" + (form.alergiaDetalhes ? ": " + form.alergiaDetalhes : ""));
    if (form.micoseOuFungoAtual === "sim") alerts.push("Micose/Fungo");
    if (form.onicoliseOuDescolamento === "sim") alerts.push("Onicólise");
  } else {
    if (form.usaAcidosOuRetinoides === "sim") alerts.push("Ácidos/Roacutan" + (form.acidosDetalhes ? ": " + form.acidosDetalhes : ""));
    if (form.exposicaoSolarRecente === "sim") alerts.push("Sol <48h");
    if (form.alergiaCeraOuCosmeticos === "sim") alerts.push("Alergia" + (form.alergiaDetalhes ? ": " + form.alergiaDetalhes : ""));
    if (form.feridasLesoesOuDermatite === "sim") alerts.push("Lesões/Dermatite");
    if (form.diabetes === "sim") alerts.push("Diabetes");
  }
  return alerts.join(" • ");
}

function recordAnamneseLogEntry_(profile, anamneseType, formObj) {
  try {
    if (!profile || !formObj || typeof formObj !== "object") return;
    var sheet = getOrCreateAnamneseLogSheet_();
    var typeLabel = anamneseType === "gel" ? "Área em Gel" : "Depilação";
    var originLabel = formObj.filledBy === "client" ? "Link público (Cliente)" : "Painel Admin (Angélica)";
    var signedLabel = formObj.assinaturaDataUrl ? "Sim" : "Não";
    var procOrAreas = anamneseType === "gel"
      ? String(formObj.procedimentoInteresse || "")
      : (Array.isArray(formObj.areasDesejadas) ? formObj.areasDesejadas.join(", ") : "");
    var obs = String(formObj.observacoes || "").trim();
    var alerts = summarizeAnamneseAlertsServer_(anamneseType, formObj);
    var clientId = String(profile.id || "");
    var clientName = String(formObj.clientFullName || profile.name || "").trim();
    var clientPhone = String(formObj.clientPhone || profile.phone || "").trim();
    var rowVals = [[new Date(), clientId, clientName, clientPhone, typeLabel, originLabel, signedLabel, procOrAreas, obs, alerts]];
    var rows = sheet.getDataRange().getValues();
    for (var i = 1; i < rows.length; i++) {
      var sameClient = String(rows[i][1] || "") === clientId || phonesMatch(rows[i][3], clientPhone);
      var sameType = String(rows[i][4] || "") === typeLabel;
      if (sameClient && sameType) {
        sheet.getRange(i + 1, 1, 1, 10).setValues(rowVals);
        return;
      }
    }
    sheet.getRange(sheet.getLastRow() + 1, 1, 1, 10).setValues(rowVals);
  } catch (logErr) {
    console.error("Failed to record anamnese log entry: " + logErr);
  }
}

function findMatchingSavedProfile_(profilesByPhone, phoneKey, clientName) {
  if (phoneKey && profilesByPhone[phoneKey]) {
    return { key: phoneKey, profile: profilesByPhone[phoneKey] };
  }
  var keys = Object.keys(profilesByPhone);
  if (phoneKey) {
    for (var i = 0; i < keys.length; i++) {
      if (phonesMatch(keys[i], phoneKey)) {
        return { key: keys[i], profile: profilesByPhone[keys[i]] };
      }
    }
  }
  var normName = String(clientName || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (normName && normName.indexOf(" ") !== -1) {
    for (var j = 0; j < keys.length; j++) {
      var p = profilesByPhone[keys[j]];
      var pName = String((p && p.name) || "").trim().toLowerCase().replace(/\s+/g, " ");
      if (pName && pName === normName) {
        return { key: keys[j], profile: p };
      }
    }
  }
  return null;
}

function getClientsData() {
  var profilesByPhone = {};
  var ss = SpreadsheetApp.openById(TARGET_SPREADSHEET_ID);
  var clientSheet = ss.getSheetByName("Perfis de Clientes");
  var savedRows = clientSheet ? clientSheet.getDataRange().getValues() : [];
  for (var i = 1; i < savedRows.length; i++) {
    var savedPhone = normalizeClientPhoneKey(savedRows[i][1]);
    var rawProfile = String(savedRows[i][2] || "");
    if (!savedPhone || !rawProfile) continue;
    try {
      var parsedSaved = JSON.parse(rawProfile);
      var existingMatch = findMatchingSavedProfile_(profilesByPhone, savedPhone, parsedSaved && parsedSaved.name);
      if (existingMatch) {
        profilesByPhone[existingMatch.key] = mergeClientProfilesServer_(parsedSaved, existingMatch.profile);
      } else {
        profilesByPhone[savedPhone] = parsedSaved;
      }
    } catch (parseError) {
      console.error("Invalid client profile JSON on row " + (i + 1));
    }
  }

  var appointmentsSheet = getOfficialSheet();
  if (appointmentsSheet) {
    var rows = appointmentsSheet.getDataRange().getValues();
    var derived = {};
    for (var r = 1; r < rows.length; r++) {
      var row = rows[r];
      var phone = String(row[2] || "");
      var phoneKey = normalizeClientPhoneKey(phone);
      var name = String(row[1] || "").trim();
      if (name.toLowerCase() === "kristine") name = "Kristine Sorensen";
      if (name.toLowerCase() === "josefina") name = "Josefina Calderón";
      if (!phoneKey || !name || String(row[8] || "").toLowerCase() === "bloqueado") continue;
      var savedMatch = findMatchingSavedProfile_(profilesByPhone, phoneKey, name);
      var targetKey = savedMatch ? savedMatch.key : phoneKey;
      var profile = derived[targetKey];
      if (!profile) {
        var saved = (savedMatch && savedMatch.profile) ? savedMatch.profile : {};
        var preferSavedName = Boolean(saved.updatedManually === true && String(saved.name || "").trim());
        var initialName = preferSavedName ? String(saved.name || "").trim() : name;
        var initials = initialName.split(/\s+/).map(function(part) { return part.charAt(0); }).slice(0, 2).join("").toUpperCase();
        profile = {
          id: saved.id || ("client-" + targetKey),
          name: initialName,
          initials: initials,
          phone: (saved.updatedManually === true && saved.phone) ? String(saved.phone) : (saved.phone || phone),
          email: saved.email || "",
          birthDate: saved.birthDate ? normalizeBirthDateToISO(saved.birthDate) : "",
          tier: saved.tier || "1ª Sessão",
          status: saved.status || "nova",
          lastVisit: saved.lastVisit || "",
          lastService: "",
          nextMaintenanceDays: Number(saved.nextMaintenanceDays || 0),
          daysRemainingOrOverdue: String(saved.daysRemainingOrOverdue || ""),
          isOverdue: saved.isOverdue === true,
          ltv: Number(saved.ltv || 0),
          ltvFormatted: String(saved.ltvFormatted || "R$ 0,00"),
          laminaType: String(saved.laminaType || ""),
          oiliness: String(saved.oiliness || ""),
          allergies: String(saved.allergies || ""),
          onycholysis: String(saved.onycholysis || ""),
          preferredShape: String(saved.preferredShape || ""),
          preferredColor: String(saved.preferredColor || ""),
          products: saved.products && typeof saved.products === "object" ? saved.products : { preparer: "", baseGel: "", tensionPoint: "", topCoat: "" },
          privateNotes: String(saved.privateNotes || ""),
          isBlacklisted: saved.isBlacklisted === true,
          blacklistReason: String(saved.blacklistReason || ""),
          anamnese: saved.anamnese && typeof saved.anamnese === "object" ? saved.anamnese : undefined,
          updatedManually: saved.updatedManually === true
        };
        derived[targetKey] = profile;
      }
      if (!profile.updatedManually && (!profile.name || name.length >= profile.name.length)) {
        profile.name = name;
        profile.initials = name.split(/\s+/).map(function(part) { return part.charAt(0); }).slice(0, 2).join("").toUpperCase();
      }
      if (!profile.updatedManually || !profile.phone) {
        profile.phone = phone;
      }
      profile.lastService = String(row[4] || profile.lastService || "");
      if (String(row[8] || "").toLowerCase() === "concluido") {
        profile.lastVisit = String(row[5] || "") + (row[6] ? " às " + String(row[6]) : "");
      }
      if (!profile.email && row[3]) {
        profile.email = String(row[3]).trim();
      }
      if (!profile.birthDate && row[16]) {
        var bd = normalizeBirthDateToISO(row[16]);
        if (bd) profile.birthDate = bd;
      }
      profile._bookingCount = Number(profile._bookingCount || 0) + 1;
      if (profile._bookingCount > 1 && !(profilesByPhone[targetKey] && profilesByPhone[targetKey].tier)) {
        profile.tier = "Frequente";
        profile.status = "frequente";
      }
    }
    Object.keys(derived).forEach(function(key) {
      profilesByPhone[key] = profilesByPhone[key]
        ? mergeClientProfilesServer_(derived[key], profilesByPhone[key])
        : derived[key];
    });
  }

  var rawClientList = Object.keys(profilesByPhone).map(function(key) {
    var p = profilesByPhone[key];
    delete p._bookingCount;
    var resolved = String(p.name || "").trim();
    if (resolved.toLowerCase() === "kristine") resolved = "Kristine Sorensen";
    if (resolved.toLowerCase() === "josefina") resolved = "Josefina Calderón";
    p.name = resolved;
    p.initials = resolved.split(/\s+/).map(function(part) { return part.charAt(0); }).slice(0, 2).join("").toUpperCase();
    if (p.birthDate) p.birthDate = normalizeBirthDateToISO(p.birthDate);
    return p;
  });

  var deduplicated = [];
  var seenIndexByName = {};
  for (var cIdx = 0; cIdx < rawClientList.length; cIdx++) {
    var cObj = rawClientList[cIdx];
    var nName = cObj.name.toLowerCase().trim();
    if (nName === "kristine" || nName === "josefina") continue; // elimina fantasmas sem sobrenome
    if (seenIndexByName[nName] !== undefined) {
      var prevIdx = seenIndexByName[nName];
      deduplicated[prevIdx] = mergeClientProfilesServer_(cObj, deduplicated[prevIdx]);
      continue;
    }
    seenIndexByName[nName] = deduplicated.length;
    deduplicated.push(cObj);
  }

  return { status: "success", clients: deduplicated };
}

function saveClientProfile(profile) {
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) {
    return { status: "error", saved: false, message: "Perfil de cliente inválido." };
  }
  var name = String(profile.name || "").trim();
  var phone = String(profile.phone || "").trim();
  var phoneKey = normalizeClientPhoneKey(phone);
  var id = String(profile.id || "").trim();
  if (!name || !phoneKey || !id) {
    return { status: "error", saved: false, message: "Nome, telefone e ID são obrigatórios para salvar a cliente." };
  }
  var sheet = getOrCreateClientsSheet();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var rows = sheet.getDataRange().getValues();
    var matchingRowIndices = [];
    var existingMerged = null;
    for (var i = 1; i < rows.length; i++) {
      var rowId = String(rows[i][0] || "").trim();
      var rowPhone = rows[i][1];
      if (rowId === id || normalizeClientPhoneKey(rowPhone) === phoneKey || phonesMatch(rowPhone, phoneKey)) {
        matchingRowIndices.push(i + 1);
        try {
          var parsedExisting = JSON.parse(String(rows[i][2] || "{}"));
          existingMerged = existingMerged
            ? mergeClientProfilesServer_(parsedExisting, existingMerged)
            : parsedExisting;
        } catch (parseErr) {}
      }
    }

    var finalProfile = existingMerged
      ? mergeClientProfilesServer_(profile, existingMerged)
      : JSON.parse(JSON.stringify(profile));
    finalProfile.id = id;
    finalProfile.name = name;
    finalProfile.phone = phone;

    var serialized = JSON.stringify(finalProfile);
    if (serialized.length > 49000) {
      return {
        status: "error",
        saved: false,
        message: "A ficha com assinatura excedeu o limite de tamanho do Google Sheets. Limpe a assinatura, assine novamente e clique em Salvar."
      };
    }

    if (matchingRowIndices.length > 0) {
      var primaryRow = matchingRowIndices[0];
      sheet.getRange(primaryRow, 1, 1, 4).setValues([[id, phoneKey, serialized, new Date()]]);
      // Remove duplicate older rows for this client so they can never overwrite the saved anamnese on read.
      for (var d = matchingRowIndices.length - 1; d >= 1; d--) {
        sheet.deleteRow(matchingRowIndices[d]);
      }
    } else {
      sheet.getRange(sheet.getLastRow() + 1, 1, 1, 4).setValues([[id, phoneKey, serialized, new Date()]]);
    }

    if (finalProfile.anamnese && typeof finalProfile.anamnese === "object") {
      if (finalProfile.anamnese.gel) recordAnamneseLogEntry_(finalProfile, "gel", finalProfile.anamnese.gel);
      if (finalProfile.anamnese.depilacao) recordAnamneseLogEntry_(finalProfile, "depilacao", finalProfile.anamnese.depilacao);
    }

    SpreadsheetApp.flush();
    return { status: "success", saved: true, clientId: id, client: finalProfile };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Garante que o telefone, nome, e-mail e data de nascimento da cliente sejam salvos
 * permanentemente na aba 'Perfis de Clientes' assim que uma reserva real é concluída,
 * preservando eventuais campos administrativos/anamnese já preenchidos.
 * Deve ser chamada apenas dentro de um fluxo que já detenha o ScriptLock.
 */
function upsertClientProfileFromBooking_(bookingInfo) {
  try {
    if (!bookingInfo || typeof bookingInfo !== "object") return;
    var name = String(bookingInfo.clientName || "").trim();
    var phone = String(bookingInfo.clientPhone || "").trim();
    var phoneKey = normalizeClientPhoneKey(phone);
    if (!name || !phoneKey || phoneKey.length < 8) return;

    var email = String(bookingInfo.clientEmail || "").trim();
    var birthDate = bookingInfo.clientBirthDate ? normalizeBirthDateToISO(bookingInfo.clientBirthDate) : "";
    var initials = name.split(/\s+/).map(function(part) { return part.charAt(0); }).slice(0, 2).join("").toUpperCase();

    var sheet = getOrCreateClientsSheet();
    var rows = sheet.getDataRange().getValues();
    for (var i = 1; i < rows.length; i++) {
      if (normalizeClientPhoneKey(rows[i][1]) === phoneKey || phonesMatch(rows[i][1], phoneKey)) {
        var existing = {};
        try {
          existing = JSON.parse(String(rows[i][2] || "{}"));
        } catch (parseErr) {
          existing = {};
        }
        if (!existing || typeof existing !== "object" || Array.isArray(existing)) existing = {};
        var existingId = String(rows[i][0] || existing.id || ("client-" + phoneKey)).trim();
        var merged = {};
        Object.keys(existing).forEach(function(k) { merged[k] = existing[k]; });
        merged.id = existingId;
        if (!merged.updatedManually || !String(merged.name || "").trim()) {
          merged.name = name;
          merged.initials = initials;
        }
        if (!merged.updatedManually || !String(merged.phone || "").trim()) {
          merged.phone = phone;
        }
        if (email && isValidEmail(email) && (!merged.updatedManually || !String(merged.email || "").trim())) {
          merged.email = email;
        }
        if (birthDate && (!merged.updatedManually || !String(merged.birthDate || "").trim())) {
          merged.birthDate = birthDate;
        }
        sheet.getRange(i + 1, 1, 1, 4).setValues([[existingId, phoneKey, JSON.stringify(merged), new Date()]]);
        return;
      }
    }

    var newId = "client-" + phoneKey;
    var created = {
      id: newId,
      name: name,
      initials: initials,
      phone: phone,
      email: email && isValidEmail(email) ? email : "",
      birthDate: birthDate || ""
    };
    sheet.getRange(sheet.getLastRow() + 1, 1, 1, 4).setValues([[newId, phoneKey, JSON.stringify(created), new Date()]]);
  } catch (clientUpsertErr) {
    console.error("Failed to upsert client profile from booking: " + clientUpsertErr);
  }
}

function submitPublicAnamnese(payload) {
  if (!payload || typeof payload !== "object") {
    return { status: "error", saved: false, message: "Dados da ficha de anamnese inválidos." };
  }
  var anamneseType = String(payload.anamneseType || payload.type || "").trim().toLowerCase();
  if (anamneseType !== "gel" && anamneseType !== "depilacao") {
    return { status: "error", saved: false, message: "Tipo de ficha de anamnese inválido (use 'gel' ou 'depilacao')." };
  }
  var form = payload.form && typeof payload.form === "object" && !Array.isArray(payload.form) ? payload.form : null;
  if (!form) {
    return { status: "error", saved: false, message: "Preencha os campos da ficha de anamnese antes de enviar." };
  }
  var clientName = String(payload.clientName || form.clientFullName || "").trim();
  if (!hasFullNameWithSurname_(clientName)) {
    return {
      status: "error",
      saved: false,
      code: "FULL_NAME_REQUIRED",
      message: "Por favor, informe nome e sobrenome completos (ex.: Maria Silva)."
    };
  }
  var clientPhone = String(payload.clientPhone || form.clientPhone || "").trim();
  var phoneDigits = clientPhone.replace(/\D/g, "");
  if (phoneDigits.length < 8 || phoneDigits.length > 15) {
    return { status: "error", saved: false, message: "Telefone/WhatsApp inválido (informe DDD e número)." };
  }
  if (form.termoAceito !== true) {
    return { status: "error", saved: false, message: "É necessário concordar com o termo de veracidade e consentimento." };
  }
  var signature = String(form.assinaturaDataUrl || "").trim();
  if (signature) {
    if (signature.indexOf("data:image/png;base64,") !== 0 && signature.indexOf("data:image/jpeg;base64,") !== 0) {
      return { status: "error", saved: false, message: "Formato da assinatura digital inválido." };
    }
    if (signature.length > 42000) {
      return { status: "error", saved: false, message: "A imagem da assinatura excede o tamanho permitido. Limpe e assine novamente." };
    }
  }

  var phoneKey = normalizeClientPhoneKey(clientPhone);
  var nowIso = new Date().toISOString();
  var sanitizedForm = JSON.parse(JSON.stringify(form));
  sanitizedForm.clientFullName = clientName;
  sanitizedForm.clientPhone = clientPhone;
  sanitizedForm.filledBy = "client";
  sanitizedForm.updatedAt = nowIso;
  if (signature && !sanitizedForm.assinadoEm) {
    sanitizedForm.assinadoEm = nowIso;
  }

  var sheet = getOrCreateClientsSheet();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var rows = sheet.getDataRange().getValues();
    var matchingRowIndices = [];
    var existingProfile = null;
    for (var i = 1; i < rows.length; i++) {
      if (normalizeClientPhoneKey(rows[i][1]) === phoneKey || phonesMatch(rows[i][1], phoneKey)) {
        matchingRowIndices.push(i + 1);
        try {
          var parsedRow = JSON.parse(String(rows[i][2] || "{}"));
          existingProfile = existingProfile
            ? mergeClientProfilesServer_(parsedRow, existingProfile)
            : parsedRow;
        } catch (e) {}
      }
    }
    var targetRow = matchingRowIndices.length > 0 ? matchingRowIndices[0] : -1;

    var initials = clientName.split(/\s+/).map(function(part) { return part.charAt(0); }).slice(0, 2).join("").toUpperCase();
    var mergedProfile = existingProfile && typeof existingProfile === "object" ? existingProfile : {
      id: "client-" + phoneKey,
      name: clientName,
      initials: initials,
      phone: clientPhone,
      email: String(form.clientEmail || "").trim(),
      birthDate: form.clientBirthDate ? normalizeBirthDateToISO(form.clientBirthDate) : "",
      tier: "1ª Sessão",
      status: "nova",
      lastVisit: "",
      lastService: "",
      nextMaintenanceDays: 0,
      daysRemainingOrOverdue: "",
      isOverdue: false,
      ltv: 0,
      ltvFormatted: "R$ 0,00",
      laminaType: "",
      oiliness: "",
      allergies: "",
      onycholysis: "",
      preferredShape: "",
      preferredColor: "",
      products: { preparer: "", baseGel: "", tensionPoint: "", topCoat: "" },
      privateNotes: "",
      isBlacklisted: false,
      blacklistReason: ""
    };

    // Only fill missing public contact info; never overwrite admin privateNotes or blacklist flags.
    if (!mergedProfile.id) mergedProfile.id = "client-" + phoneKey;
    if (!mergedProfile.updatedManually) {
      mergedProfile.name = clientName;
      mergedProfile.initials = initials;
      mergedProfile.phone = clientPhone;
    }
    if (!mergedProfile.birthDate && form.clientBirthDate) {
      mergedProfile.birthDate = normalizeBirthDateToISO(form.clientBirthDate);
    }
    if (!mergedProfile.email && form.clientEmail) {
      mergedProfile.email = String(form.clientEmail).trim();
    }
    if (!mergedProfile.anamnese || typeof mergedProfile.anamnese !== "object") {
      mergedProfile.anamnese = {};
    }
    mergedProfile.anamnese[anamneseType] = sanitizedForm;

    var serializedPublic = JSON.stringify(mergedProfile);
    if (serializedPublic.length > 49000) {
      return {
        status: "error",
        saved: false,
        message: "A ficha com assinatura excedeu o tamanho máximo permitido. Limpe a assinatura e assine novamente."
      };
    }

    var rowValues = [[mergedProfile.id, phoneKey, serializedPublic, new Date()]];
    if (targetRow !== -1) {
      sheet.getRange(targetRow, 1, 1, 4).setValues(rowValues);
      for (var dup = matchingRowIndices.length - 1; dup >= 1; dup--) {
        sheet.deleteRow(matchingRowIndices[dup]);
      }
    } else {
      sheet.getRange(sheet.getLastRow() + 1, 1, 1, 4).setValues(rowValues);
    }
    recordAnamneseLogEntry_(mergedProfile, anamneseType, sanitizedForm);
    SpreadsheetApp.flush();
    return {
      status: "success",
      saved: true,
      clientId: mergedProfile.id,
      anamneseType: anamneseType,
      updatedAt: nowIso,
      message: "Ficha de anamnese enviada e salva com sucesso!"
    };
  } finally {
    lock.releaseLock();
  }
}

function deleteClientProfile(clientIdOrPhone) {
  var key = String(clientIdOrPhone || "").trim();
  if (!key) return { status: "error", message: "Identificador ou telefone da cliente obrigatório." };
  var phoneKey = normalizeClientPhoneKey(key);

  var ss = SpreadsheetApp.openById(TARGET_SPREADSHEET_ID);
  var clientSheet = ss.getSheetByName("Perfis de Clientes");
  if (!clientSheet) return { status: "success", deleted: false, notFound: true, message: "Aba 'Perfis de Clientes' não encontrada." };

  var rows = clientSheet.getDataRange().getValues();
  var deleted = 0;
  for (var i = rows.length - 1; i >= 1; i--) {
    var rowPhone = normalizeClientPhoneKey(rows[i][1]);
    var rowKey = String(rows[i][0] || "").trim();
    if ((phoneKey && rowPhone === phoneKey) || rowKey === key) {
      clientSheet.deleteRow(i + 1);
      deleted++;
    }
  }
  return { status: "success", deleted: deleted > 0, notFound: deleted === 0, deletedCount: deleted };
}

function getPublicPaymentConfigData() {
  var data = getAppSettingsData();
  var payment = data.settings && data.settings.PAYMENT_CONFIG && typeof data.settings.PAYMENT_CONFIG === "object"
    ? data.settings.PAYMENT_CONFIG : {};
  var config = {
    pixKey: String(payment.pixKey || ""),
    pixBeneficiary: String(payment.pixBeneficiary || ""),
    depositAmount: Number(payment.depositAmount === undefined ? 40 : payment.depositAmount),
  };
  return {
    status: "success",
    configured: Boolean(config.pixKey.trim() && config.pixBeneficiary.trim()),
    paymentConfig: config
  };
}

function getPublicGalleryPhotosData() {
  try {
    var folder = DriveApp.getFolderById("1JGypjL9OqGL5i2OUrjiGMKxkWD11YuAw");
    var files = folder.getFiles();
    var photos = [];
    while (files.hasNext()) {
      var file = files.next();
      if (file.isTrashed() || String(file.getMimeType() || "").indexOf("image/") !== 0) continue;
      var id = file.getId();
      photos.push({
        id: id,
        title: "Nail Art",
        subtitle: "Portfólio Espaço Angélica do Carmo",
        url: buildDriveImageUrl_(id, "w1000"),
        thumbnailUrl: buildDriveImageUrl_(id, "w800")
      });
    }
    return { status: "success", photos: photos };
  } catch (error) {
    console.error("Public gallery read failed: " + error);
    return { status: "error", message: "A galeria oficial do Google Drive está indisponível." };
  }
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return responseJSON({ status: "error", message: "Corpo da requisição vazio." });
    }

    var data = JSON.parse(e.postData.contents);

    // Agendamento público: usa validações de cliente, catálogo, data, horário,
    // concorrência e duplicidade abaixo. Ações administrativas continuam exigindo token.
    var isPublicBooking = data.action === "createBooking" || data.action === "getPublicSchedule" || data.action === "getPublicAvailability" || data.action === "getPublicStudioAddress" || data.action === "getPublicPaymentConfig" || data.action === "getPublicGalleryPhotos" || data.action === "getServices" || data.action === "lookupPublicClientByPhone" || data.action === "lookupPublicAppointmentsByPhone" || data.action === "createAdminSession" || data.action === "submitPublicAnamnese" || data.action === "getPublicProfessionals";
    var auth = null;
    if (!isPublicBooking) {
      var tokenProvided = data.token || data.authToken || data.key || (e.parameter && e.parameter.token);
      auth = validateAuthorization(tokenProvided);
      if (!auth.valid) {
        return responseJSON({ status: "error", message: auth.error });
      }
    }

    var isProfessionalSession = Boolean(auth && auth.role === "professional");
    var professionalOwnerOnlyActions = [
      "saveWeeklySchedule",
      "getAppSettings",
      "saveAppSetting",
      "getClients",
      "saveClient",
      "deleteClient",
      "saveService",
      "deleteService",
      "syncCalendarNow",
      "auditCalendarFirstSync",
      "runCalendarFirstSyncDryRun",
      "deleteGoogleCalendarBlock",
      "getEmailStatus",
      "sendAdminEmail",
      "testEmailNotification",
      "getWhatsAppStatus",
      "getWhatsAppLogs",
      "testWhatsAppMessage",
      "uploadImage",
      "uploadServiceImage"
    ];
    if (isProfessionalSession && professionalOwnerOnlyActions.indexOf(String(data.action || "")) !== -1) {
      return responseJSON({
        status: "error",
        success: false,
        code: "FORBIDDEN_FOR_PROFESSIONAL",
        message: "Acesso restrito à administradora titular."
      });
    }

    // Public createBooking requests deliberately continue into the single validated
    // booking flow below. Do not persist bookings in an early shortcut that bypasses
    // official service, payment, duration, conflict and concurrency validation.

    if (data.action === "createAdminSession") return responseJSON(createAdminSession(data.password, data.professionalId));
    if (data.action === "revokeAdminSession") return responseJSON(revokeAdminSession(data.token));
    // Image uploads are administrative writes: doPost has already validated the admin session.
    if (data.action === "uploadImage" || data.action === "uploadServiceImage") {
      var imageData = String(data.base64Data || data.imageBase64 || "").replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
      var imageName = String(data.fileName || "portfolio-" + new Date().getTime() + ".jpg").trim();
      var imageMimeType = String(data.mimeType || "image/jpeg").trim();
      var imageUrl = uploadImageToDrive(imageData, imageName, imageMimeType);
      return responseJSON({ status: "success", success: true, uploaded: true, imageUrl: imageUrl, url: imageUrl, message: "Imagem enviada para a pasta oficial do Google Drive." });
    }

    if (data.action === "getPublicAvailability") return responseJSON(getPublicAvailabilityData());
    if (data.action === "getPublicStudioAddress") return responseJSON(getPublicStudioAddressData());
    if (data.action === "getPublicPaymentConfig") return responseJSON(getPublicPaymentConfigData());
    if (data.action === "getPublicGalleryPhotos") return responseJSON(getPublicGalleryPhotosData());
    if (data.action === "lookupPublicClientByPhone") return responseJSON(lookupPublicClientByPhone(data.phone));
    if (data.action === "lookupPublicAppointmentsByPhone") return responseJSON(lookupPublicAppointmentsByPhone(data.phone));
    if (data.action === "submitPublicAnamnese") return responseJSON(submitPublicAnamnese(data));
    if (data.action === "getPublicProfessionals") return responseJSON(getPublicProfessionalsData());

    if (data.action === "getPublicSchedule") {    return responseJSON(getPublicScheduleData());  }    // Persistent weekly schedule and date/time blocks.
    // These administrative actions use the authorization check above.
    if (data.action === "getScheduleConfig") {
      return responseJSON(getScheduleConfigData());
    }

    if (data.action === "saveWeeklySchedule") {
      return responseJSON(saveWeeklyScheduleConfig(data.weeklySchedule));
    }

    if (data.action === "saveScheduleBlock") {
      if (isProfessionalSession) {
        var blockCopy = Object.assign({}, data.block || {});
        if (blockCopy.professionalId && normalizeProfessionalIdServer_(blockCopy.professionalId) !== auth.professionalId) {
          return responseJSON({
            status: "error",
            success: false,
            code: "FORBIDDEN_FOR_PROFESSIONAL",
            message: "Você só pode criar bloqueios na sua própria agenda."
          });
        }
        blockCopy.professionalId = auth.professionalId;
        return responseJSON(saveScheduleBlock(blockCopy));
      }
      return responseJSON(saveScheduleBlock(data.block));
    }

    if (data.action === "deleteScheduleBlock") {
      return responseJSON(deleteScheduleBlock(data.blockId, isProfessionalSession ? auth.professionalId : null));
    }

    if (data.action === "getAppSettings") {
      var appSettingsRes = getAppSettingsData();
      if (appSettingsRes && appSettingsRes.settings && Array.isArray(appSettingsRes.settings.PROFESSIONALS_CONFIG)) {
        appSettingsRes.settings.PROFESSIONALS_CONFIG = appSettingsRes.settings.PROFESSIONALS_CONFIG.map(function(p) {
          if (!p || typeof p !== "object") return p;
          var cleanProf = JSON.parse(JSON.stringify(p));
          cleanProf.hasAccessPin = Boolean(cleanProf.accessPinHash || cleanProf.hasAccessPin);
          delete cleanProf.accessPinHash;
          delete cleanProf.accessPin;
          return cleanProf;
        });
      }
      return responseJSON(appSettingsRes);
    }
    if (data.action === "saveAppSetting") {
      return responseJSON(saveAppSetting(data.settingKey, data.value));
    }

    if (data.action === "getEmailStatus") {
      return responseJSON(getEmailStatusData());
    }
    if (data.action === "sendAdminEmail") {
      return responseJSON(sendAdminEmailNotification(data));
    }
    if (data.action === "testEmailNotification") {
      return responseJSON(sendTestEmailNotification());
    }

    if (data.action === "getWhatsAppStatus") {
      return responseJSON({ status: "success", success: true, ...getWhatsAppStatusData() });
    }
    if (data.action === "getWhatsAppLogs") {
      return responseJSON({ status: "success", success: true, logs: getWhatsAppLogsData() });
    }
    if (data.action === "testWhatsAppMessage") {
      return responseJSON(processWhatsAppConfirmation(data, true));
    }
    if (data.action === "sendWhatsAppConfirmation") {
      return responseJSON(processWhatsAppConfirmation(data, false));
    }

    if (data.action === "getClients") {
      return responseJSON(getClientsData());
    }
    if (data.action === "saveClient") {
      return responseJSON(saveClientProfile(data.client));
    }
    if (data.action === "auditCalendarFirstSync") {
      return responseJSON(auditCalendarFirstSyncConfig());
    }
    if (data.action === "runCalendarFirstSyncDryRun") {
      return responseJSON(runCalendarFirstSyncDryRun(data.options || { daysAhead: 365 }));
    }
    if (data.action === "syncCalendarNow") {
      try {
        var syncResult = syncCalendarBookingsAndDurations({ dryRun: false, daysAhead: 365 });
        return responseJSON({
          status: syncResult && syncResult.status === "success" ? "success" : "error",
          synced: Boolean(syncResult && syncResult.status === "success"),
          dryRun: Boolean(syncResult && syncResult.dryRun),
          writeEnabled: Boolean(syncResult && syncResult.writeEnabled),
          counts: syncResult ? syncResult.counts : null,
          syncedAt: new Date().toISOString(),
          message: syncResult && syncResult.status !== "success" ? ("Sincronização retornou: " + String(syncResult.status || syncResult.errorCode || "erro")) : "Sincronização com o Google Agenda concluída."
        });
      } catch (syncError) {
        console.error("syncCalendarNow failed: " + syncError);
        return responseJSON({
          status: "error",
          synced: false,
          syncedAt: new Date().toISOString(),
          message: "Falha ao sincronizar com o Google Agenda: " + String(syncError && (syncError.message || syncError) || "erro desconhecido")
        });
      }
    }
    if (data.action === "deleteClient") {
      return responseJSON(deleteClientProfile(data.clientId || data.phone || data.id));
    }

    // 2. Leitura administrativa segura via POST (token no corpo)
    if (data.action === "getAppointments") {
      var calendarSyncMeta = null;
      if (!isProfessionalSession && data.syncCalendar === true && typeof syncCalendarBookingsAndDurations === "function") {
        try {
          var liveSync = syncCalendarBookingsAndDurations({ dryRun: false, daysAhead: 365 });
          calendarSyncMeta = {
            status: liveSync && liveSync.status === "success" ? "success" : "error",
            synced: Boolean(liveSync && liveSync.status === "success"),
            counts: liveSync ? liveSync.counts : null,
            syncedAt: new Date().toISOString(),
            error: liveSync && liveSync.status !== "success" ? ("Sincronização retornou: " + String(liveSync.status || liveSync.errorCode || "erro")) : undefined
          };
        } catch (liveSyncErr) {
          console.error("getAppointments live sync failed: " + liveSyncErr);
          calendarSyncMeta = {
            status: "error",
            synced: false,
            syncedAt: new Date().toISOString(),
            error: "Falha ao sincronizar Google Agenda: " + String(liveSyncErr && (liveSyncErr.message || liveSyncErr) || "erro desconhecido")
          };
        }
      }
      return fetchAppointmentsFromSheet(calendarSyncMeta, isProfessionalSession ? auth.professionalId : null);
    }

    if (data.action === "deleteGoogleCalendarBlock") {
      var syntheticGoogleBlockId = String(data.appointmentId || "").trim();
      var googleBlockMatch = syntheticGoogleBlockId.match(/^gcal-busy-(.+)-(\d{4}-\d{2}-\d{2})$/);
      if (!googleBlockMatch) {
        return responseJSON({ status: "error", message: "ID do bloqueio do Google Agenda inválido." });
      }
      var googleEventId = googleBlockMatch[1];
      var googleBlockDate = googleBlockMatch[2];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(googleBlockDate)) {
        return responseJSON({ status: "error", message: "Data do bloqueio inválida." });
      }

      var googleDeleteLock = LockService.getScriptLock();
      try {
        googleDeleteLock.waitLock(15000);
      } catch (googleLockErr) {
        return responseJSON({ status: "error", message: "Tempo limite esgotado ao aguardar desbloqueio." });
      }

      try {
        var googleDeleteSheet = getOfficialSheet();
        if (!googleDeleteSheet) {
          return responseJSON({ status: "error", message: "Aba 'Agendamentos' não encontrada na planilha oficial." });
        }
        var googleSheetRows = googleDeleteSheet.getDataRange().getValues();
        for (var googleRowIndex = 1; googleRowIndex < googleSheetRows.length; googleRowIndex++) {
          var linkedCalendarEventId = String(googleSheetRows[googleRowIndex][19] || "").trim();
          if (linkedCalendarEventId && linkedCalendarEventId === googleEventId) {
            return responseJSON({ status: "error", message: "Este evento está vinculado a um agendamento oficial de cliente. Para proteger o atendimento, ele não pode ser desbloqueado por esta função." });
          }
        }

        var googleCalendar = getBookingCalendar_();
        var googleEvent = googleCalendar.getEventById(googleEventId);
        if (!googleEvent) {
          return responseJSON({ status: "error", message: "O evento já não existe no Google Agenda. Sincronize o painel novamente." });
        }
        var googleTz = Session.getScriptTimeZone() || "America/Sao_Paulo";
        var eventStartKey = Utilities.formatDate(googleEvent.getStartTime(), googleTz, "yyyy-MM-dd");
        var eventEndKey = Utilities.formatDate(new Date(googleEvent.getEndTime().getTime() - 1), googleTz, "yyyy-MM-dd");
        if (googleBlockDate < eventStartKey || googleBlockDate > eventEndKey) {
          return responseJSON({ status: "error", message: "A data do bloqueio não corresponde à ocorrência selecionada no Google Agenda." });
        }

        googleEvent.deleteEvent();

        var removedSheetBlocks = 0;
        for (var googleDeleteRow = googleSheetRows.length - 1; googleDeleteRow >= 1; googleDeleteRow--) {
          var sheetBlockId = String(googleSheetRows[googleDeleteRow][9] || "").trim();
          var sheetBlockStatus = String(googleSheetRows[googleDeleteRow][8] || "").trim().toLowerCase();
          if ((sheetBlockId === syntheticGoogleBlockId || sheetBlockId === googleEventId) && sheetBlockStatus === "bloqueado") {
            googleDeleteSheet.deleteRow(googleDeleteRow + 1);
            removedSheetBlocks++;
          }
        }
        try { deleteScheduleBlock(googleEventId); } catch (scheduleBlockErr) {}
        try { deleteScheduleBlock(syntheticGoogleBlockId); } catch (syntheticBlockErr) {}

        return responseJSON({
          status: "success",
          deleted: true,
          calendarDeleted: true,
          sheetDeleted: removedSheetBlocks,
          appointmentId: syntheticGoogleBlockId,
          message: "Bloqueio removido do Google Agenda e os registros de bloqueio correspondentes foram liberados na planilha."
        });
      } finally {
        googleDeleteLock.releaseLock();
      }
    }

    if (data.action === "deleteAppointment") {
      var appointmentIdToDelete = data.appointmentId ? String(data.appointmentId).trim() : "";
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(appointmentIdToDelete)) {
        return responseJSON({ status: "error", success: false, message: "ID do agendamento inválido." });
      }

      var deleteLock = LockService.getScriptLock();
      try {
        deleteLock.waitLock(15000);
      } catch (lockErr) {
        return responseJSON({ status: "error", success: false, message: "Tempo limite esgotado ao aguardar bloqueio para exclusão." });
      }

      try {
        var deleteSheet = getOfficialSheet();
        if (!deleteSheet) {
          return responseJSON({ status: "error", success: false, message: "Aba 'Agendamentos' não encontrada na planilha oficial." });
        }

        var deleteBlockProfMap = buildScheduleBlockProfessionalMap_();
        var appointmentRows = deleteSheet.getDataRange().getValues();
        var rowsToDelete = [];
        var calendarEventIdsToDelete = [];
        for (var rowIndex = 1; rowIndex < appointmentRows.length; rowIndex++) {
          var rowAppointmentId = appointmentRows[rowIndex][9] ? String(appointmentRows[rowIndex][9]).trim() : "";
          var generatedSheetId = "apt-sheet-" + rowIndex;
          if (rowAppointmentId === appointmentIdToDelete || generatedSheetId === appointmentIdToDelete) {
            if (isProfessionalSession && resolveEffectiveRowProfessionalId_(appointmentRows[rowIndex], deleteBlockProfMap) !== auth.professionalId) {
              return responseJSON({
                status: "error",
                success: false,
                deleted: false,
                code: "FORBIDDEN_FOR_PROFESSIONAL",
                message: "Você só pode excluir registros da sua própria agenda."
              });
            }
            rowsToDelete.push(rowIndex + 1);
            // Column T (index 19) stores the linked Google Calendar event ID.
            var linkedEventId = String(appointmentRows[rowIndex][19] || "").trim();
            if (linkedEventId && calendarEventIdsToDelete.indexOf(linkedEventId) === -1) {
              calendarEventIdsToDelete.push(linkedEventId);
            }
          }
        }

        if (!rowsToDelete.length) {
          return responseJSON({
            status: "success", success: true, deleted: false, notFound: true,
            deletedCount: 0, appointmentId: appointmentIdToDelete,
            message: "Agendamento já não consta na planilha."
          });
        }

        // Delete linked Calendar events first. If Calendar cannot be updated,
        // keep the Sheet rows intact so synchronization cannot recreate the booking.
        if (calendarEventIdsToDelete.length) {
          try {
            var deleteCalendar = getBookingCalendar_();
            for (var eventIndex = 0; eventIndex < calendarEventIdsToDelete.length; eventIndex++) {
              var eventToDelete = deleteCalendar.getEventById(calendarEventIdsToDelete[eventIndex]);
              if (!eventToDelete) {
                throw new Error("O evento vinculado " + calendarEventIdsToDelete[eventIndex] + " não foi encontrado no Google Agenda. A planilha foi preservada.");
              }
              eventToDelete.deleteEvent();
            }
          } catch (calendarDeleteError) {
            console.error("deleteAppointment Calendar delete failed: " + String(calendarDeleteError));
            return responseJSON({
              status: "error", success: false, deleted: false, persisted: false,
              calendarDeleted: false, sheetDeleted: 0,
              message: "Não foi possível excluir o evento no Google Agenda. A planilha não foi alterada. " +
                String(calendarDeleteError && (calendarDeleteError.message || calendarDeleteError) || "")
            });
          }
        }

        // Remove Sheet rows only after every linked Calendar event was deleted.
        rowsToDelete.sort(function(a, b) { return b - a; });
        for (var deleteIndex = 0; deleteIndex < rowsToDelete.length; deleteIndex++) {
          deleteSheet.deleteRow(rowsToDelete[deleteIndex]);
        }

        // Also clear any matching schedule-config block metadata when applicable.
        if (appointmentIdToDelete.indexOf("block") >= 0) {
          try { deleteScheduleBlock(appointmentIdToDelete); } catch (scheduleDeleteError) {}
        }

        SpreadsheetApp.flush();
        return responseJSON({
          status: "success", success: true, deleted: true, persisted: true,
          calendarDeleted: calendarEventIdsToDelete.length > 0,
          calendarDeletedCount: calendarEventIdsToDelete.length,
          sheetDeleted: rowsToDelete.length,
          deletedCount: rowsToDelete.length,
          appointmentId: appointmentIdToDelete,
          message: calendarEventIdsToDelete.length
            ? "Agendamento removido do Google Agenda e da planilha."
            : "Agendamento removido da planilha."
        });
      } finally {
        deleteLock.releaseLock();
      }
    }

    if (data.action === "updateAppointment") {
      var rawUpdateId = data.appointmentId ? String(data.appointmentId).trim() : "";
      if (!rawUpdateId || !/^(apt|test|e2e)-[a-zA-Z0-9_-]{1,64}$/.test(rawUpdateId)) {
        return responseJSON({ status: "error", message: "ID do agendamento inválido ou ausente para atualização." });
      }

      var updateLock = LockService.getScriptLock();
      try {
        updateLock.waitLock(15000);
      } catch (lockErr) {
        return responseJSON({ status: "error", message: "Tempo limite esgotado ao aguardar bloqueio para atualização." });
      }

      try {
        var updateSheet = getOfficialSheet();
        if (!updateSheet) {
          return responseJSON({ status: "error", message: "Aba 'Agendamentos' não encontrada na planilha oficial." });
        }

        var updateRows = updateSheet.getDataRange().getValues();
        var editScope = String(data.editScope || "single").trim().toLowerCase() === "series" ? "series" : "single";
        var allowUpdateClientOverlap = data.allowClientOverlap === true || data.allowClientOverlap === "true";
        var incomingRecurrence = data.recurrence && typeof data.recurrence === "object" ? data.recurrence : null;
        var incomingSeriesId = incomingRecurrence && incomingRecurrence.seriesId ? String(incomingRecurrence.seriesId).trim() : "";
        var recIdMatch = /^(.+)-rec-(\d+)$/i.exec(rawUpdateId);
        var parsedSessionNum = recIdMatch ? Number(recIdMatch[2]) : (incomingRecurrence && Number(incomingRecurrence.currentSession) ? Number(incomingRecurrence.currentSession) : 1);

        var foundRowIndex = -1;
        for (var u = 1; u < updateRows.length; u++) {
          var rowId = updateRows[u][9] ? String(updateRows[u][9]).trim() : "";
          if (rowId && rowId.toLowerCase() === rawUpdateId.toLowerCase()) {
            foundRowIndex = u + 1;
            break;
          }
        }

        var parentRowIndex = findRecurringParentRowIndex_(updateRows, rawUpdateId, incomingSeriesId);
        var isMaterializingVirtualOccurrence = false;
        var existingRowData = null;

        if (foundRowIndex === -1) {
          // If this is a recurring occurrence expanded in memory from Session 1 (not yet stored as its own row),
          // materialize it into the Sheet using the parent row as defaults so single-session rescheduling works cleanly.
          if (parentRowIndex !== -1 && (recIdMatch || (incomingRecurrence && parsedSessionNum > 1))) {
            isMaterializingVirtualOccurrence = true;
            existingRowData = updateRows[parentRowIndex - 1].slice();
            existingRowData[9] = rawUpdateId;
            existingRowData[19] = ""; // Materialized child does not share Session 1's Calendar event ID.
            var parentRecBase = parseRowRecurrenceJson_(updateRows[parentRowIndex - 1][18]) || {};
            var materializedRec = incomingRecurrence ? JSON.parse(JSON.stringify(incomingRecurrence)) : JSON.parse(JSON.stringify(parentRecBase));
            if (!materializedRec.seriesId && parentRecBase.seriesId) materializedRec.seriesId = parentRecBase.seriesId;
            materializedRec.currentSession = parsedSessionNum > 1 ? parsedSessionNum : 2;
            existingRowData[18] = JSON.stringify(materializedRec);
          } else {
            return responseJSON({
              status: "error",
              notFound: true,
              appointmentId: rawUpdateId,
              message: "Agendamento " + rawUpdateId + " não encontrado na planilha oficial."
            });
          }
        } else {
          existingRowData = updateRows[foundRowIndex - 1];
        }

        if (isProfessionalSession) {
          var updateBlockProfMap = buildScheduleBlockProfessionalMap_();
          var existingOwnerProfId = resolveEffectiveRowProfessionalId_(existingRowData, updateBlockProfMap);
          if (existingOwnerProfId !== auth.professionalId) {
            return responseJSON({
              status: "error",
              success: false,
              persisted: false,
              code: "FORBIDDEN_FOR_PROFESSIONAL",
              message: "Você só pode editar registros da sua própria agenda."
            });
          }
          if (data.professionalId !== undefined && normalizeProfessionalIdServer_(data.professionalId) !== auth.professionalId) {
            return responseJSON({
              status: "error",
              success: false,
              persisted: false,
              code: "FORBIDDEN_FOR_PROFESSIONAL",
              message: "Não é permitido transferir agendamentos para outra profissional."
            });
          }
        }

        var existingRowRecurrence = parseRowRecurrenceJson_(existingRowData[18]);
        var effectiveSeriesId = incomingSeriesId || (existingRowRecurrence && existingRowRecurrence.seriesId ? String(existingRowRecurrence.seriesId).trim() : "");
        if (parentRowIndex === -1 && effectiveSeriesId) {
          parentRowIndex = findRecurringParentRowIndex_(updateRows, rawUpdateId, effectiveSeriesId);
        }

        var finalStatus = data.status !== undefined ? String(data.status).trim().toLowerCase() : String(existingRowData[8] || "").trim().toLowerCase();
        var finalDate = data.date !== undefined ? normalizeBookingDate(data.date) : normalizeBookingDate(existingRowData[5]);
        var finalTimeSource = data.time !== undefined ? data.time : existingRowData[6];
        var finalTimeKey = normalizeBookingTime(finalTimeSource);
        var originalDateKey = data.originalDate ? normalizeBookingDate(data.originalDate) : normalizeBookingDate(existingRowData[5]);
        // Validate canonical date (yyyy-MM-dd) and time (HH:mm) before conflict checks,
        // Google Calendar parsing (Utilities.parseDate), or Sheet writes.
        if (data.date !== undefined && !isValidBookingDateKey(finalDate)) {
          return responseJSON({
            status: "error", success: false, persisted: false,
            message: "Data inválida. Use o formato AAAA-MM-DD ou DD/MM/AAAA (ex.: 2026-12-01)."
          });
        }
        if (finalStatus !== "bloqueado" && (data.time !== undefined || finalTimeKey)) {
          if (!isValidBookingTime(finalTimeKey)) {
            return responseJSON({
              status: "error", success: false, persisted: false,
              message: "Horário inválido. Use o formato HH:mm (ex.: 13:30)."
            });
          }
        }
        var targetDuration = null;
        var previousDuration = null;
        var normalizedTargetAdditionalIds = null;
        var linkedCalendarEventId = isMaterializingVirtualOccurrence ? "" : String(existingRowData[19] || "").trim();
        var currentDateKey = normalizeBookingDate(existingRowData[5]);
        var currentTimeKey = normalizeBookingTime(existingRowData[6]);

        if (finalStatus !== "cancelado" && finalStatus !== "bloqueado" && finalDate && finalTimeKey) {
          var prevServiceId = String(existingRowData[15] || "").trim();
          var prevServiceTitle = String(existingRowData[4] || "").trim();
          var prevMainDur = getServiceDurationMinutes(prevServiceId, prevServiceTitle);
          if (prevMainDur && prevMainDur > 0) {
            previousDuration = prevMainDur;
            try {
              var prevAdds = existingRowData[13] ? JSON.parse(String(existingRowData[13])) : [];
              if (Array.isArray(prevAdds)) {
                for (var pa = 0; pa < prevAdds.length; pa++) {
                  var pAddId = String(prevAdds[pa] || "").trim();
                  if (!pAddId) continue;
                  var pFinishing = resolveOfficialFinishingAddon_(pAddId, true);
                  if (pFinishing) {
                    previousDuration += Number(pFinishing.durationMinutes || FINISHING_ADDON_DURATION_MINUTES);
                    continue;
                  }
                  var pAddDur = getServiceDurationMinutes(pAddId, "");
                  if (pAddDur && pAddDur > 0) previousDuration += pAddDur;
                }
              }
            } catch (prevErr) {}
          }

          var targetServiceId = data.serviceId !== undefined ? String(data.serviceId).trim() : String(existingRowData[15] || "").trim();
          var targetServiceTitle = data.serviceTitle !== undefined ? String(data.serviceTitle).trim() : String(existingRowData[4] || "").trim();
          targetDuration = getServiceDurationMinutes(targetServiceId, targetServiceTitle);
          if (!targetDuration || targetDuration <= 0) {
            return responseJSON({
              status: "error",
              success: false,
              persisted: false,
              message: "A duração oficial do procedimento não está configurada na planilha oficial. Entre em contato com o atelier."
            });
          }
          var targetAdditionalIds = [];
          try {
            targetAdditionalIds = data.additionalServiceIds !== undefined
              ? (Array.isArray(data.additionalServiceIds) ? normalizeAdditionalServiceIdsForStorage_(data.additionalServiceIds) : [])
              : (existingRowData[13] ? normalizeAdditionalServiceIdsForStorage_(JSON.parse(String(existingRowData[13]))) : []);
          } catch (e) {}
          normalizedTargetAdditionalIds = targetAdditionalIds;
          if (Array.isArray(targetAdditionalIds)) {
            for (var td = 0; td < targetAdditionalIds.length; td++) {
              var rawTargetAddId = String(targetAdditionalIds[td] || "").trim();
              if (!rawTargetAddId) continue;
              var targetFinishingAddon = resolveOfficialFinishingAddon_(rawTargetAddId, true);
              if (targetFinishingAddon) {
                targetDuration += Number(targetFinishingAddon.durationMinutes || FINISHING_ADDON_DURATION_MINUTES);
                continue;
              }
              var addDur = getServiceDurationMinutes(rawTargetAddId, "");
              if (!addDur || addDur <= 0) {
                return responseJSON({
                  status: "error",
                  success: false,
                  persisted: false,
                  message: "A duração oficial do procedimento não está configurada na planilha oficial. Entre em contato com o atelier."
                });
              }
              targetDuration += addDur;
            }
          }

          var targetStart = timeToMinutes(finalTimeKey);
          var targetEnd = targetStart !== null ? targetStart + targetDuration : null;

          // updateAppointment is admin-authenticated: blocks do not prevent admin rescheduling,
          // and real-client overlaps return CLIENT_OVERLAP unless allowClientOverlap=true.
          if (!allowUpdateClientOverlap && targetStart !== null && targetEnd !== null) {
            for (var chk = 1; chk < updateRows.length; chk++) {
              if (!isMaterializingVirtualOccurrence && chk === foundRowIndex - 1) continue;
              var otherRow = updateRows[chk];
              var otherId = String(otherRow[9] || "").trim();
              if (otherId.toLowerCase() === rawUpdateId.toLowerCase()) continue;
              var otherStatus = String(otherRow[8] || "").trim().toLowerCase();
              if (otherStatus === "cancelado" || otherStatus === "teste_sistema" || otherStatus === "bloqueado") continue;
              var targetUpdateProfId = normalizeProfessionalIdServer_(data.professionalId !== undefined ? data.professionalId : existingRowData[22]);
              var otherProfId = normalizeProfessionalIdServer_(otherRow[22]);
              if (otherProfId !== targetUpdateProfId) continue;
              var otherDate = normalizeBookingDate(otherRow[5]);
              if (otherDate !== finalDate) continue;

              var otherTimeRaw = String(otherRow[6] || "").trim();
              var otherTimeKey = normalizeBookingTime(otherTimeRaw);
              var otherStart = timeToMinutes(otherTimeKey);
              if (otherStart === null) continue;
              var otherServiceId = String(otherRow[15] || "").trim();
              var otherServiceTitle = String(otherRow[4] || "").trim();
              var otherDuration = getServiceDurationMinutes(otherServiceId, otherServiceTitle);
              try {
                var otherAdds = otherRow[13] ? JSON.parse(String(otherRow[13])) : [];
                if (Array.isArray(otherAdds)) {
                  for (var oai = 0; oai < otherAdds.length; oai++) {
                    var oAddId = String(otherAdds[oai] || "").trim();
                    var oFinishing = resolveOfficialFinishingAddon_(oAddId, true);
                    if (oFinishing) {
                      otherDuration = (otherDuration || 0) + Number(oFinishing.durationMinutes || FINISHING_ADDON_DURATION_MINUTES);
                      continue;
                    }
                    var oAddDur = getServiceDurationMinutes(oAddId, "");
                    if (oAddDur) otherDuration = (otherDuration || 0) + oAddDur;
                  }
                }
              } catch (e) {}

              if (otherDuration && otherDuration > 0 && intervalsOverlap(targetStart, targetEnd, otherStart, otherStart + otherDuration)) {
                var overlapClient = String(otherRow[1] || "").trim();
                var overlapTime = otherTimeKey || otherTimeRaw;
                return responseJSON({
                  status: "error",
                  success: false,
                  persisted: false,
                  conflict: true,
                  clientOverlap: true,
                  code: "CLIENT_OVERLAP",
                  conflictingClientName: overlapClient,
                  conflictingTime: overlapTime,
                  conflictingService: otherServiceTitle,
                  message: "Já existe um atendimento agendado neste horário" +
                    (overlapClient ? " (" + overlapClient + " às " + overlapTime + ")" : " (às " + overlapTime + ")") +
                    ". Confirme se deseja remarcar mesmo assim."
                });
              }
            }
          }
        }

        // Calendar-first consistency: update a linked Calendar event before committing the Sheet row.
        // If Calendar cannot be updated on a date/time move, abort without changing the Sheet so a later sync cannot revert it.
        var appointmentDateTimeChanged = !isMaterializingVirtualOccurrence && (finalDate !== currentDateKey || finalTimeKey !== currentTimeKey);
        var appointmentDurationChanged = !isMaterializingVirtualOccurrence && !appointmentDateTimeChanged &&
          finalStatus !== "cancelado" && finalStatus !== "bloqueado" &&
          targetDuration !== null && targetDuration > 0 &&
          (previousDuration === null || targetDuration !== previousDuration) &&
          (data.serviceId !== undefined || data.serviceTitle !== undefined || data.additionalServiceIds !== undefined);
        if (appointmentDateTimeChanged && linkedCalendarEventId) {
          if (typeof Calendar === "undefined" || !Calendar.Events ||
              typeof Calendar.Events.get !== "function" || typeof Calendar.Events.patch !== "function") {
            return responseJSON({
              status: "error", success: false, persisted: false,
              message: "O serviço avançado Google Calendar API não está disponível. O horário não foi alterado."
            });
          }
          if (!targetDuration || targetDuration <= 0) {
            return responseJSON({
              status: "error", success: false, persisted: false,
              message: "Não foi possível determinar a duração oficial para atualizar o Google Agenda."
            });
          }
          try {
            var linkedCalendarId = getBookingCalendarId_();
            var linkedCalendarEvent = Calendar.Events.get(linkedCalendarId, linkedCalendarEventId);
            if (!linkedCalendarEvent || linkedCalendarEvent.status === "cancelled") {
              throw new Error("O evento vinculado não existe mais no Google Agenda.");
            }
            if (!isValidBookingDateKey(finalDate) || !isValidBookingTime(finalTimeKey)) {
              throw new Error("Data ou horário inválido para o Google Agenda (" + finalDate + " " + finalTimeKey + ").");
            }
            var updateTimeZone = Session.getScriptTimeZone() || "America/Sao_Paulo";
            var calendarStart = Utilities.parseDate(finalDate + " " + finalTimeKey, updateTimeZone, "yyyy-MM-dd HH:mm");
            var calendarEnd = new Date(calendarStart.getTime() + targetDuration * 60000);
            Calendar.Events.patch({
              start: { dateTime: calendarStart.toISOString(), timeZone: updateTimeZone },
              end: { dateTime: calendarEnd.toISOString(), timeZone: updateTimeZone }
            }, linkedCalendarId, linkedCalendarEventId);
          } catch (calendarUpdateError) {
            console.error("updateAppointment Calendar patch failed: " + String(calendarUpdateError));
            return responseJSON({
              status: "error", success: false, persisted: false,
              message: "Não foi possível atualizar o evento no Google Agenda. A planilha não foi alterada. " +
                String(calendarUpdateError && (calendarUpdateError.message || calendarUpdateError) || "")
            });
          }
        } else if (appointmentDurationChanged && linkedCalendarEventId) {
          // When only procedure/additionals changed, update the linked Google Calendar event end time safely
          // so public availability and Calendar match the new duration immediately without blocking Sheet edits.
          try {
            if (typeof Calendar !== "undefined" && Calendar.Events &&
                typeof Calendar.Events.get === "function" && typeof Calendar.Events.patch === "function" &&
                isValidBookingDateKey(finalDate) && isValidBookingTime(finalTimeKey)) {
              var durCalendarId = getBookingCalendarId_();
              var durCalendarEvent = Calendar.Events.get(durCalendarId, linkedCalendarEventId);
              if (durCalendarEvent && durCalendarEvent.status !== "cancelled") {
                var durTimeZone = Session.getScriptTimeZone() || "America/Sao_Paulo";
                var durStart = Utilities.parseDate(finalDate + " " + finalTimeKey, durTimeZone, "yyyy-MM-dd HH:mm");
                var durEnd = new Date(durStart.getTime() + targetDuration * 60000);
                try {
                  CacheService.getScriptCache().put("CFS_INTERNAL_SYNC_LOCK", String(new Date().getTime()), 20);
                } catch (cacheLockErr) {}
                Calendar.Events.patch({
                  end: { dateTime: durEnd.toISOString(), timeZone: durTimeZone }
                }, durCalendarId, linkedCalendarEventId);
              }
            }
          } catch (durCalendarErr) {
            console.warn("updateAppointment Calendar duration patch skipped: " + String(durCalendarErr));
          }
        }

        // Preserve recurring session linkage when editing a single session and freeze/sync upcomingDates on Session 1
        // so moving one occurrence (e.g., 25/12 -> 23/12) never resurrects the old date on sync.
        var finalRecurrenceObj = incomingRecurrence !== null
          ? JSON.parse(JSON.stringify(incomingRecurrence))
          : (existingRowRecurrence ? JSON.parse(JSON.stringify(existingRowRecurrence)) : null);
        if (finalRecurrenceObj && editScope === "single" && !isMaterializingVirtualOccurrence && foundRowIndex === parentRowIndex && finalDate !== currentDateKey) {
          finalRecurrenceObj.upcomingDates = computeRecurringUpcomingDatesServer_(currentDateKey, finalRecurrenceObj);
        }

        var existingPricingJson = String(existingRowData[21] || "").trim();
        var hasIncomingPricingUpdate =
          data.customTotalPrice !== undefined ||
          data.discountAmount !== undefined ||
          data.originalPrice !== undefined;
        var nextPricingJson = existingPricingJson;
        if (hasIncomingPricingUpdate) {
          var incomingCustomTotal = data.customTotalPrice !== undefined && data.customTotalPrice !== null && String(data.customTotalPrice).trim() !== ""
            ? parseOfficialCurrencyNumber_(data.customTotalPrice)
            : null;
          var incomingDiscountAmt = data.discountAmount !== undefined && data.discountAmount !== null && String(data.discountAmount).trim() !== ""
            ? parseOfficialCurrencyNumber_(data.discountAmount)
            : 0;
          var incomingOriginalPrice = data.originalPrice !== undefined && data.originalPrice !== null && String(data.originalPrice).trim() !== ""
            ? parseOfficialCurrencyNumber_(data.originalPrice)
            : null;
          if ((incomingCustomTotal !== null && incomingCustomTotal <= 0) || (incomingDiscountAmt !== null && incomingDiscountAmt < 0)) {
            return responseJSON({
              status: "error",
              success: false,
              persisted: false,
              message: "Valor de pacote ou desconto inválido."
            });
          }
          nextPricingJson = buildPricingAdjustmentJson_(incomingOriginalPrice, incomingCustomTotal, incomingDiscountAmt);
        }

        ensureOptionalBookingHeaders(updateSheet);
        if (isMaterializingVirtualOccurrence) {
          var newRowClientName = data.clientName !== undefined ? String(data.clientName).trim() : String(existingRowData[1] || "").trim();
          var newRowPhone = data.clientPhone !== undefined ? String(data.clientPhone).trim() : String(existingRowData[2] || "").trim();
          var newRowEmail = data.clientEmail !== undefined ? String(data.clientEmail).trim() : String(existingRowData[3] || "").trim();
          var newRowServiceTitle = data.serviceTitle !== undefined ? String(data.serviceTitle).trim() : String(existingRowData[4] || "").trim();
          var newRowDeposit = data.depositAmount !== undefined ? Number(data.depositAmount) : Number(existingRowData[7] || 0);
          var newRowStatus = data.status !== undefined ? String(data.status).trim() : (String(existingRowData[8] || "confirmado").trim() || "confirmado");
          var newRowNotes = data.notes !== undefined ? String(data.notes).trim() : String(existingRowData[10] || "").trim();
          var newRowLocation = data.appointmentLocation !== undefined ? String(data.appointmentLocation).trim() : String(existingRowData[11] || "salon").trim();
          var newRowAddress = data.homeAddress !== undefined ? String(data.homeAddress).trim() : String(existingRowData[12] || "").trim();
          var newRowAddIds = data.additionalServiceIds !== undefined
            ? JSON.stringify(normalizeAdditionalServiceIdsForStorage_(data.additionalServiceIds))
            : String(existingRowData[13] || "[]");
          var newRowCustomReq = data.customRequest !== undefined ? String(data.customRequest).trim() : String(existingRowData[14] || "").trim();
          var newRowServiceId = data.serviceId !== undefined ? String(data.serviceId).trim() : String(existingRowData[15] || "").trim();
          var newRowBirth = data.clientBirthDate !== undefined ? String(data.clientBirthDate || "").trim() : String(existingRowData[16] || "").trim();
          var newRowPayment = data.paymentMethod !== undefined ? String(data.paymentMethod || "").trim() : String(existingRowData[17] || "").trim();
          if (finalRecurrenceObj) {
            finalRecurrenceObj.currentSession = parsedSessionNum > 1 ? parsedSessionNum : 2;
            if (originalDateKey && finalDate && originalDateKey !== finalDate) {
              finalRecurrenceObj.rescheduledFrom = originalDateKey;
            }
          }
          updateSheet.appendRow([
            new Date(),
            newRowClientName,
            newRowPhone,
            newRowEmail,
            newRowServiceTitle,
            finalDate,
            finalStatus === "bloqueado" ? String(finalTimeSource || "").trim() : finalTimeKey,
            newRowDeposit,
            newRowStatus,
            rawUpdateId,
            newRowNotes,
            newRowLocation,
            newRowLocation === "home" ? newRowAddress : "",
            newRowAddIds,
            newRowCustomReq,
            newRowServiceId,
            newRowBirth,
            newRowPayment,
            finalRecurrenceObj ? JSON.stringify(finalRecurrenceObj) : "",
            "",
            "",
            nextPricingJson,
            normalizeProfessionalIdServer_(data.professionalId !== undefined ? data.professionalId : existingRowData[22]),
            data.professionalName !== undefined ? String(data.professionalName).trim() : String(existingRowData[23] || "").trim()
          ]);
          foundRowIndex = updateSheet.getLastRow();
        } else {
          if (data.clientName !== undefined) updateSheet.getRange(foundRowIndex, 2).setValue(String(data.clientName).trim());
          if (data.clientPhone !== undefined) updateSheet.getRange(foundRowIndex, 3).setValue(String(data.clientPhone).trim());
          if (data.clientEmail !== undefined) updateSheet.getRange(foundRowIndex, 4).setValue(String(data.clientEmail).trim());
          if (data.serviceTitle !== undefined) updateSheet.getRange(foundRowIndex, 5).setValue(String(data.serviceTitle).trim());
          if (data.date !== undefined) updateSheet.getRange(foundRowIndex, 6).setValue(finalDate);
          if (data.time !== undefined) updateSheet.getRange(foundRowIndex, 7).setValue(finalStatus === "bloqueado" ? String(data.time).trim() : finalTimeKey);
          if (data.depositAmount !== undefined) updateSheet.getRange(foundRowIndex, 8).setValue(Number(data.depositAmount));
          if (data.status !== undefined) updateSheet.getRange(foundRowIndex, 9).setValue(String(data.status).trim());
          if (data.notes !== undefined) updateSheet.getRange(foundRowIndex, 11).setValue(String(data.notes).trim());
          if (data.appointmentLocation !== undefined) updateSheet.getRange(foundRowIndex, 12).setValue(String(data.appointmentLocation).trim());
          if (data.homeAddress !== undefined) updateSheet.getRange(foundRowIndex, 13).setValue(String(data.homeAddress).trim());
          if (data.additionalServiceIds !== undefined) updateSheet.getRange(foundRowIndex, 14).setValue(JSON.stringify(normalizeAdditionalServiceIdsForStorage_(data.additionalServiceIds)));
          if (data.customRequest !== undefined) updateSheet.getRange(foundRowIndex, 15).setValue(String(data.customRequest).trim());
          if (data.serviceId !== undefined) updateSheet.getRange(foundRowIndex, 16).setValue(String(data.serviceId).trim());
          if (data.clientBirthDate !== undefined) updateSheet.getRange(foundRowIndex, 17).setValue(String(data.clientBirthDate || "").trim());
          if (data.paymentMethod !== undefined) updateSheet.getRange(foundRowIndex, 18).setValue(String(data.paymentMethod || "").trim());
          if (data.recurrence !== undefined || (finalRecurrenceObj && editScope === "single" && foundRowIndex === parentRowIndex && finalDate !== currentDateKey)) {
            updateSheet.getRange(foundRowIndex, 19).setValue(finalRecurrenceObj ? JSON.stringify(finalRecurrenceObj) : "");
          }
          if (hasIncomingPricingUpdate) {
            updateSheet.getRange(foundRowIndex, 22).setValue(nextPricingJson);
          }
          if (data.professionalId !== undefined) {
            var updatedProf = resolveBookingProfessional_(data.professionalId);
            updateSheet.getRange(foundRowIndex, 23).setValue(normalizeProfessionalIdServer_(data.professionalId));
            updateSheet.getRange(foundRowIndex, 24).setValue(
              data.professionalName !== undefined ? String(data.professionalName).trim() : (updatedProf ? updatedProf.name : "")
            );
          }
        }

        // Sync Session 1's upcomingDates whenever a child recurring occurrence (session >= 2) changes date.
        if (editScope === "single" && parentRowIndex !== -1 && parentRowIndex !== foundRowIndex && finalDate && parsedSessionNum >= 2) {
          var parentRec = parseRowRecurrenceJson_(updateRows[parentRowIndex - 1][18]);
          if (parentRec) {
            var parentBaseDate = normalizeBookingDate(updateRows[parentRowIndex - 1][5]);
            var nextUpcoming = computeRecurringUpcomingDatesServer_(parentBaseDate, parentRec);
            var targetIdx = parsedSessionNum - 2;
            if (targetIdx >= 0 && targetIdx < nextUpcoming.length) {
              nextUpcoming[targetIdx] = finalDate;
            } else if (originalDateKey) {
              var origIdx = nextUpcoming.indexOf(originalDateKey);
              if (origIdx !== -1) nextUpcoming[origIdx] = finalDate;
            }
            parentRec.upcomingDates = nextUpcoming;
            updateSheet.getRange(parentRowIndex, 19).setValue(JSON.stringify(parentRec));
          }
        }

        // When user explicitly selects editScope === "series", propagate time/service updates to future sibling rows.
        if (editScope === "series" && effectiveSeriesId) {
          var seriesIdLower = effectiveSeriesId.toLowerCase();
          var cutoffDate = currentDateKey || finalDate;
          for (var sib = 1; sib < updateRows.length; sib++) {
            var sibRowNum = sib + 1;
            if (sibRowNum === foundRowIndex) continue;
            var sibRec = parseRowRecurrenceJson_(updateRows[sib][18]);
            if (!sibRec || String(sibRec.seriesId || "").trim().toLowerCase() !== seriesIdLower) continue;
            var sibDate = normalizeBookingDate(updateRows[sib][5]);
            if (cutoffDate && sibDate && sibDate < cutoffDate) continue;
            if (data.status !== undefined && finalStatus === "cancelado") {
              updateSheet.getRange(sibRowNum, 9).setValue("cancelado");
              sibRec.isCancelled = true;
              updateSheet.getRange(sibRowNum, 19).setValue(JSON.stringify(sibRec));
            } else {
              if (data.serviceTitle !== undefined) updateSheet.getRange(sibRowNum, 5).setValue(String(data.serviceTitle).trim());
              if (data.time !== undefined && finalTimeKey) updateSheet.getRange(sibRowNum, 7).setValue(finalTimeKey);
              if (data.additionalServiceIds !== undefined) updateSheet.getRange(sibRowNum, 14).setValue(JSON.stringify(normalizeAdditionalServiceIdsForStorage_(data.additionalServiceIds)));
              if (data.serviceId !== undefined) updateSheet.getRange(sibRowNum, 16).setValue(String(data.serviceId).trim());
              if (hasIncomingPricingUpdate) updateSheet.getRange(sibRowNum, 22).setValue(nextPricingJson);
            }
          }
        }

        SpreadsheetApp.flush();

        var persistedServiceId = data.serviceId !== undefined ? String(data.serviceId).trim() : String(existingRowData[15] || "").trim();
        var persistedServiceTitle = data.serviceTitle !== undefined ? String(data.serviceTitle).trim() : String(existingRowData[4] || "").trim();
        var persistedAdditionalIds = normalizedTargetAdditionalIds !== null
          ? normalizedTargetAdditionalIds
          : (data.additionalServiceIds !== undefined
            ? normalizeAdditionalServiceIdsForStorage_(data.additionalServiceIds)
            : (function() { try { var parsed = JSON.parse(String(existingRowData[13] || "[]")); return Array.isArray(parsed) ? normalizeAdditionalServiceIdsForStorage_(parsed) : []; } catch (e) { return []; } })());

        return responseJSON({
          status: "success",
          updated: true,
          persisted: true,
          materialized: isMaterializingVirtualOccurrence,
          editScope: editScope,
          appointmentId: rawUpdateId,
          date: finalDate,
          time: finalStatus === "bloqueado" ? String(finalTimeSource || "").trim() : finalTimeKey,
          serviceId: persistedServiceId,
          serviceTitle: persistedServiceTitle,
          additionalServiceIds: persistedAdditionalIds,
          serviceDuration: targetDuration && targetDuration > 0 ? (targetDuration + " min") : undefined,
          recurrence: finalRecurrenceObj || undefined,
          message: "Agendamento atualizado com sucesso na planilha oficial."
        });
      } finally {
        updateLock.releaseLock();
      }
    }

    if (data.action === "getServices") {
      return responseJSON(getOfficialServicesCatalogueResponse());
    }

    if (data.action === "saveService") {
      var sIdToSave = data.id ? String(data.id).trim() : "";
      if (!sIdToSave) {
        return responseJSON({ status: "error", message: "ID do serviço obrigatório." });
      }

      var parsedPrice = parseOfficialCurrencyNumber_(data.price);
      if (parsedPrice === null || !isFinite(parsedPrice) || parsedPrice <= 0) {
        return responseJSON({ status: "error", message: "O preço do procedimento deve ser um valor numérico maior que zero." });
      }

      var servLock = LockService.getScriptLock();
      try {
        servLock.waitLock(15000);
      } catch (lockErr) {
        return responseJSON({ status: "error", message: "Tempo limite ao aguardar bloqueio para salvar serviço." });
      }

      try {
        var ssForSave = SpreadsheetApp.openById(TARGET_SPREADSHEET_ID);
        var saveSheetResolution = resolveServicesSheetForCategory_(data.category, ssForSave);
        if (!saveSheetResolution.ok || !saveSheetResolution.sheet) {
          return responseJSON({
            status: "error",
            code: saveSheetResolution.errorCode,
            candidates: saveSheetResolution.candidates,
            message: saveSheetResolution.message
          });
        }
        var saveServSheet = saveSheetResolution.sheet;
        var saveTargetName = typeof saveServSheet.getName === "function" ? String(saveServSheet.getName() || "") : "";
        var isTargetDepilation = normalizeOfficialTabKey_(saveTargetName) === "depilacao";

        var existingRows = saveServSheet.getDataRange().getValues();
        var matchingTargetRows = [];
        for (var sr = 1; sr < existingRows.length; sr++) {
          if (String(existingRows[sr][0] || '').trim().toLowerCase() === sIdToSave.toLowerCase()) {
            matchingTargetRows.push(sr + 1);
          }
        }
        var foundServRow = matchingTargetRows.length > 0 ? matchingTargetRows[0] : -1;

        var specsArr = Array.isArray(data.specs)
          ? data.specs.map(function(item) { return String(item || '').trim(); }).filter(Boolean)
          : String(data.specs || '').split(',').map(function(item) { return item.trim(); }).filter(Boolean);
        var specsStr = specsArr.join(', ');
        var priceNum = Math.round(parsedPrice * 100) / 100;
        var priceFmt = formatOfficialBrlPrice_(priceNum);
        var isActive = data.active !== false && String(data.active).toLowerCase() !== 'false';
        var normalizedCategory = isTargetDepilation
          ? 'depilacao'
          : (String(data.category || 'alongamento').trim() || 'alongamento');
        var normalizedImageUrl = normalizeDriveImageUrl_(data.imageUrl);
        var savedAt = new Date();

        var rowData = [
          sIdToSave,
          String(data.title || '').trim(),
          normalizedCategory,
          priceNum,
          priceFmt,
          String(data.duration || '1h 30min').trim(),
          String(data.badge || '').trim(),
          String(data.description || '').trim(),
          String(data.note || '').trim(),
          normalizedImageUrl,
          specsStr,
          isActive,
          savedAt
        ];

        if (foundServRow > 0) {
          saveServSheet.getRange(foundServRow, 1, 1, 13).setValues([rowData]);
        } else {
          saveServSheet.appendRow(rowData);
        }

        // Remove stale duplicate rows with the same ID from any other catalog sheet
        // (or extra duplicates in the target sheet) so old values never shadow the update.
        var removedDuplicates = 0;
        if (matchingTargetRows.length > 1 && typeof saveServSheet.deleteRow === "function") {
          for (var dupIdx = matchingTargetRows.length - 1; dupIdx >= 1; dupIdx--) {
            saveServSheet.deleteRow(matchingTargetRows[dupIdx]);
            removedDuplicates++;
          }
        }
        var allCatalogSheetsRes = resolveOfficialServiceCatalogSheets_(ssForSave);
        if (allCatalogSheetsRes.ok && Array.isArray(allCatalogSheetsRes.sheets)) {
          for (var cs = 0; cs < allCatalogSheetsRes.sheets.length; cs++) {
            var otherSheet = allCatalogSheetsRes.sheets[cs];
            if (!otherSheet || otherSheet === saveServSheet) continue;
            var otherName = typeof otherSheet.getName === "function" ? String(otherSheet.getName() || "") : "";
            if (otherName && saveTargetName && otherName === saveTargetName) continue;
            if (typeof otherSheet.deleteRow !== "function") continue;
            var otherRows = otherSheet.getDataRange().getValues();
            for (var orIdx = otherRows.length - 1; orIdx >= 1; orIdx--) {
              if (String(otherRows[orIdx][0] || '').trim().toLowerCase() === sIdToSave.toLowerCase()) {
                otherSheet.deleteRow(orIdx + 1);
                removedDuplicates++;
              }
            }
          }
        }

        var persistedService = {
          id: sIdToSave,
          title: rowData[1],
          category: rowData[2],
          price: priceNum,
          priceFormatted: priceFmt,
          duration: rowData[5],
          badge: rowData[6],
          description: rowData[7],
          note: rowData[8],
          imageUrl: normalizedImageUrl,
          specs: specsArr,
          active: isActive,
          updatedAt: savedAt.toISOString()
        };

        return responseJSON({
          status: "success",
          saved: true,
          serviceId: sIdToSave,
          sheetName: saveTargetName,
          removedDuplicateRows: removedDuplicates,
          service: persistedService,
          message: "Serviço salvo com sucesso na planilha oficial."
        });
      } finally {
        servLock.releaseLock();
      }
    }

    if (data.action === "deleteService") {
      var sIdToDelete = data.id ? String(data.id).trim() : "";
      if (!sIdToDelete) {
        return responseJSON({ status: "error", message: "ID do serviço obrigatório para exclusão." });
      }

      var delServLock = LockService.getScriptLock();
      try {
        delServLock.waitLock(15000);
      } catch (lockErr) {
        return responseJSON({ status: "error", message: "Tempo limite ao aguardar bloqueio para exclusão de serviço." });
      }

      try {
        var targetDeleteSheets = [];
        if (data.category !== undefined && String(data.category || "").trim()) {
          var deleteCatRes = resolveServicesSheetForCategory_(data.category);
          if (!deleteCatRes.ok || !deleteCatRes.sheet) {
            return responseJSON({
              status: "error",
              code: deleteCatRes.errorCode,
              candidates: deleteCatRes.candidates,
              message: deleteCatRes.message
            });
          }
          targetDeleteSheets = [deleteCatRes.sheet];
        } else {
          var deleteAllRes = resolveOfficialServiceCatalogSheets_(SpreadsheetApp.openById(TARGET_SPREADSHEET_ID));
          if (!deleteAllRes.ok) {
            return responseJSON({
              status: "error",
              code: deleteAllRes.errorCode,
              candidates: deleteAllRes.candidates,
              message: deleteAllRes.message
            });
          }
          targetDeleteSheets = deleteAllRes.sheets;
        }

        var deletedServCount = 0;
        for (var delSheetIdx = 0; delSheetIdx < targetDeleteSheets.length; delSheetIdx++) {
          var delServSheet = targetDeleteSheets[delSheetIdx];
          var allServRows = delServSheet.getDataRange().getValues();
          for (var ds = allServRows.length - 1; ds >= 1; ds--) {
            if (String(allServRows[ds][0] || '').trim().toLowerCase() === sIdToDelete.toLowerCase()) {
              delServSheet.deleteRow(ds + 1);
              deletedServCount++;
            }
          }
        }

        return responseJSON({
          status: "success",
          deleted: deletedServCount > 0,
          notFound: deletedServCount === 0,
          serviceId: sIdToDelete,
          message: deletedServCount > 0 ? "Serviço excluído da planilha oficial." : "Serviço não encontrado na planilha."
        });
      } finally {
        delServLock.releaseLock();
      }
    }

    if (data.action === "listDrivePhotos") {
      var driveFolder;
      try {
        driveFolder = DriveApp.getFolderById("1JGypjL9OqGL5i2OUrjiGMKxkWD11YuAw");
      } catch (folderError) {
        return responseJSON({ status: "error", message: "Não foi possível abrir a pasta oficial de fotos no Google Drive." });
      }
      var driveFiles;
      try {
        driveFiles = driveFolder.getFiles();
      } catch (listErr) {
        console.error("listDrivePhotos getFiles failed: " + listErr);
        return responseJSON({ status: "error", message: "Não foi possível listar os ficheiros da pasta oficial de fotos no Google Drive." });
      }
      var photos = [];
      while (driveFiles.hasNext()) {
        try {
          var driveFile = driveFiles.next();
          if (driveFile.isTrashed() || String(driveFile.getMimeType() || "").indexOf("image/") !== 0) continue;
          var fileId = driveFile.getId();
          photos.push({
            id: fileId,
            name: driveFile.getName(),
            url: buildDriveImageUrl_(fileId, "w1000"),
            thumbnailUrl: buildDriveImageUrl_(fileId, "w600"),
            updatedAt: driveFile.getLastUpdated().toISOString()
          });
        } catch (itemErr) {
          console.warn("listDrivePhotos skipped inaccessible Drive item: " + itemErr);
        }
      }
      photos.sort(function(a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); });
      return responseJSON({ status: "success", photos: photos, total: photos.length });
    }

    if (data.action === "uploadPhoto") {
      if (!data.imageBase64) {
        return responseJSON({ status: "error", message: "Conteúdo da imagem (base64) ausente." });
      }

      var photoLock = LockService.getScriptLock();
      try {
        photoLock.waitLock(15000);
      } catch (lockErr) {
        return responseJSON({ status: "error", message: "Tempo limite ao aguardar bloqueio para upload de foto." });
      }

      try {
        // Pasta oficial de fotos dos serviços e imagens de apresentação.
        // O usuário/conta que executa este Apps Script precisa ter permissão de editor nesta pasta.
        var folderId = "1JGypjL9OqGL5i2OUrjiGMKxkWD11YuAw";
        var folder = DriveApp.getFolderById(folderId);
        var contentType = data.mimeType || "image/jpeg";
        var decoded = Utilities.base64Decode(data.imageBase64);
        var fileName = data.fileName || ("servico-" + new Date().getTime() + ".jpg");
        var blob = Utilities.newBlob(decoded, contentType, fileName);
        var file;
        try {
          file = folder.createFile(blob);
        } catch (createErr) {
          console.error("uploadPhoto createFile failed: " + createErr);
          return responseJSON({
            status: "error",
            code: "DRIVE_WRITE_DENIED",
            message: "Sem permissão de escrita na pasta oficial do Google Drive. Confirme se a conta que executa o Apps Script tem acesso de Editor na pasta."
          });
        }
        var sharingApplied = true;
        try {
          file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
        } catch (shareErr) {
          // Quando a pasta oficial pertence a outra conta e restringe alteração de partilha por editores,
          // o ficheiro já criado herda a permissão de visualização da pasta. Não abortar o upload.
          sharingApplied = false;
          console.warn("uploadPhoto: file created (" + file.getId() + ") without explicit setSharing (inherited folder ACL): " + shareErr);
        }
        var fileId = file.getId();
        // URL de thumbnail em alta resolução compatível com <img> em todos os navegadores.
        var photoUrl = buildDriveImageUrl_(fileId, "w1000");

        return responseJSON({
          status: "success",
          url: photoUrl,
          thumbnailUrl: buildDriveImageUrl_(fileId, "w600"),
          fileId: fileId,
          sharingApplied: sharingApplied,
          message: "Foto armazenada com sucesso no Google Drive."
        });
      } finally {
        photoLock.releaseLock();
      }
    }

    if (data.action === "blockSchedule" || data.status === "bloqueado") {
      var rawBlockId = data.appointmentId ? String(data.appointmentId).trim() : "";
      if (!rawBlockId || !/^(apt|test|e2e)-[a-zA-Z0-9_-]{1,64}$/.test(rawBlockId)) {
        return responseJSON({ status: "error", message: "ID de bloqueio inválido ou fora do padrão (permitido: apt-*, test-* ou e2e-*)." });
      }

      var blockDate = data.date ? String(data.date).trim() : "";
      if (!blockDate) {
        return responseJSON({ status: "error", message: "Data do bloqueio ausente." });
      }

      var blockLock = LockService.getScriptLock();
      try {
        blockLock.waitLock(15000);
      } catch (lockErr) {
        return responseJSON({ status: "error", message: "Tempo limite esgotado ao aguardar bloqueio para gravar bloqueio de data." });
      }

      try {
        var blockSheet = getOfficialSheet();
        if (!blockSheet) {
          return responseJSON({ status: "error", message: "Aba 'Agendamentos' não encontrada na planilha oficial." });
        }

        var blockRows = blockSheet.getDataRange().getValues();
        for (var b = 1; b < blockRows.length; b++) {
          var rowBlockId = blockRows[b][9] ? String(blockRows[b][9]).trim() : "";
          if (rowBlockId && rowBlockId.toLowerCase() === rawBlockId.toLowerCase()) {
            return responseJSON({
              status: "success",
              duplicate: true,
              persisted: true,
              emailSent: false,
              emailSuppressed: true,
              message: "Bloqueio " + rawBlockId + " já consta na planilha oficial.",
              appointmentId: rawBlockId
            });
          }
        }

        var scheduleBlockProfByIdForSave = buildScheduleBlockProfessionalMap_();
        var rawIncomingBlockProf = data.professionalId !== undefined && String(data.professionalId || "").trim()
          ? normalizeProfessionalIdServer_(data.professionalId)
          : "";
        if (isProfessionalSession) {
          if (rawIncomingBlockProf && rawIncomingBlockProf !== auth.professionalId) {
            return responseJSON({
              status: "error",
              success: false,
              persisted: false,
              code: "FORBIDDEN_FOR_PROFESSIONAL",
              message: "Você só pode criar bloqueios na sua própria agenda."
            });
          }
          rawIncomingBlockProf = auth.professionalId;
        }
        var blockProfId = rawIncomingBlockProf || scheduleBlockProfByIdForSave[rawBlockId.toLowerCase()] || "angelica";
        var blockProfObj = resolveBookingProfessional_(blockProfId);
        var blockProfName = data.professionalName ? String(data.professionalName).trim() : (blockProfObj ? blockProfObj.name : "Angélica do Carmo");
        ensureOptionalBookingHeaders(blockSheet);
        blockSheet.appendRow([
          new Date(),
          data.clientName ? String(data.clientName).trim() : 'Protocolo Ateliê',
          data.clientPhone ? String(data.clientPhone).trim() : '',
          data.clientEmail ? String(data.clientEmail).trim() : '',
          data.serviceTitle ? String(data.serviceTitle).trim() : 'Bloqueio de Agenda',
          blockDate,
          data.time ? String(data.time).trim() : 'Dia Inteiro',
          0,
          'bloqueado',
          rawBlockId,
          data.notes ? String(data.notes).trim() : (data.blockReason || 'Bloqueio administrativo'),
          'salon', '', '[]', '', '', '', '', '', '', '', '',
          blockProfId,
          blockProfName
        ]);

        return responseJSON({
          status: "success",
          persisted: true,
          duplicate: false,
          emailSent: false,
          emailSuppressed: true,
          message: "Bloqueio registrado com sucesso na planilha oficial.",
          appointmentId: rawBlockId
        });
      } finally {
        blockLock.releaseLock();
      }
    }

    // 3. Mecanismo de Teste Autenticado e Controlado pelo Backend
    // Testes NÃO gravam na aba oficial 'Agendamentos' e NÃO enviam e-mails/WhatsApp
    var isTestExecution = Boolean(
      data.action === "testConnection" ||
      data.action === "verifyWebhook" ||
      data.isTest === true ||
      data.isTest === "true"
    );

    if (isTestExecution) {
      var lockTest = LockService.getScriptLock();
      try {
        lockTest.waitLock(5000);
      } catch (lockErr) {
        return responseJSON({ status: "error", message: "Tempo limite esgotado ao testar bloqueio de concorrência." });
      }
      try {
        var sheetTest = getOfficialSheet();
        if (!sheetTest) {
          return responseJSON({ status: "error", message: "Aba 'Agendamentos' não encontrada na planilha oficial." });
        }
        return responseJSON({
          status: "success",
          test: true,
          persisted: false,
          emailSent: false,
          emailSuppressed: true,
          message: "Teste autenticado de conectividade e permissões validado com sucesso. Nenhuma linha foi gravada na aba oficial Agendamentos e nenhum e-mail foi disparado.",
          appointmentId: data.appointmentId ? String(data.appointmentId).trim() : ("test-" + new Date().getTime())
        });
      } finally {
        lockTest.releaseLock();
      }
    }

    // 4. Bloqueio de concorrência atômico para gravação de reserva real
    var lock = LockService.getScriptLock();
    try {
      lock.waitLock(15000);
    } catch (lockErr) {
      return responseJSON({
        status: "error",
        success: false,
        persisted: false,
        code: "LOCK_TIMEOUT",
        message: "Tempo limite esgotado ao aguardar confirmação segura do agendamento. Por favor, tente novamente."
      });
    }

    try {
      // 5. Validação estrita do ID da reserva (reservas reais públicas exigem prefixo apt-*)
      var rawId = data.appointmentId ? String(data.appointmentId).trim() : "";
      if (!rawId || !/^(apt|test|e2e)-[a-zA-Z0-9_-]{1,64}$/.test(rawId)) {
        return responseJSON({
          status: "error",
          message: "ID da reserva inválido, ausente ou fora do padrão (permitido: apt-*, test-* ou e2e-*)."
        });
      }

      // 6. Validação estrita dos dados da cliente (exige nome e sobrenome completos)
      var clientName = data.clientName ? String(data.clientName).trim() : "";
      if (!hasFullNameWithSurname_(clientName)) {
        return responseJSON({
          status: "error",
          success: false,
          persisted: false,
          code: "FULL_NAME_REQUIRED",
          message: "Por favor, informe nome e sobrenome completos (ex.: Maria Silva)."
        });
      }

      var clientPhone = data.clientPhone ? String(data.clientPhone).trim() : "";
      var clientBirthDate = String(data.clientBirthDate || "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(clientBirthDate) || clientBirthDate > Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "America/Sao_Paulo", "yyyy-MM-dd")) {
        return responseJSON({ status: "error", persisted: false, message: "A data de nascimento é obrigatória e deve ser uma data válida no passado." });
      }
      var phoneDigits = clientPhone.replace(/\D/g, "");
      if (phoneDigits.length < 8 || phoneDigits.length > 15) {
        return responseJSON({
          status: "error",
          message: "Telefone da cliente inválido (deve conter entre 8 e 15 dígitos)."
        });
      }

      // 7. Validação financeira baseada exclusivamente nas abas oficiais de catálogo.
      // Não aceitar preços ou títulos enviados pelo navegador como fonte de verdade.
      var bookingSheetsResolution = resolveOfficialServiceCatalogSheets_(SpreadsheetApp.openById(TARGET_SPREADSHEET_ID));
      if (!bookingSheetsResolution.ok) {
        return responseJSON({
          status: "error",
          code: bookingSheetsResolution.errorCode,
          candidates: bookingSheetsResolution.candidates,
          message: bookingSheetsResolution.message + " Nenhum agendamento foi gravado."
        });
      }
      var serviceSheetsForBooking = bookingSheetsResolution.sheets;

      var hasAnyServiceRows = serviceSheetsForBooking.some(function(sheet) {
        return sheet.getLastRow() > 1;
      });
      if (!hasAnyServiceRows) {
        return responseJSON({ status: "error", message: "O catálogo oficial de serviços está vazio. Nenhum agendamento foi gravado." });
      }

      // Resolve main-catalog and Depilação services against the same official tabs
      // used by the public catalogue. The browser never supplies authoritative prices.
      var cachedServiceSheetRows = serviceSheetsForBooking.map(function(sheet) {
        return {
          isDepilation: normalizeOfficialTabKey_(sheet.getName()) === "depilacao",
          rows: sheet.getDataRange().getValues()
        };
      });

      function findOfficialServiceWithStatus(serviceId, serviceTitle, allowInactive) {
        var idToFind = String(serviceId || "").trim().toLowerCase();
        var titleToFind = String(serviceTitle || "").trim().toLowerCase();
        var bestMatch = null;
        var bestMeta = null;
        for (var sheetIndex = 0; sheetIndex < cachedServiceSheetRows.length; sheetIndex++) {
          var sheetEntry = cachedServiceSheetRows[sheetIndex];
          var serviceRowsForBooking = sheetEntry.rows;
          for (var rowIndex = 1; rowIndex < serviceRowsForBooking.length; rowIndex++) {
            var serviceRow = serviceRowsForBooking[rowIndex];
            var rowId = String(serviceRow[0] || "").trim();
            if (!rowId) continue;
            var isActive = serviceRow[11] !== false && String(serviceRow[11]).toLowerCase() !== "false";
            if (!allowInactive && !isActive) continue;
            var rowTitle = String(serviceRow[1] || "").trim();
            var rowCategory = sheetEntry.isDepilation ? "depilacao" : String(serviceRow[2] || "").trim();
            var parsedRowPrice = parseOfficialCurrencyNumber_(serviceRow[3]);
            var rowPrice = parsedRowPrice !== null ? parsedRowPrice : Number(serviceRow[3]);
            var matchesId = idToFind && (
              rowId.toLowerCase() === idToFind ||
              (idToFind === "blindagem" && rowId.toLowerCase() === "blindagem-homens-incolor")
            );
            var matchesTitle = titleToFind && (
              rowTitle.toLowerCase() === titleToFind ||
              (titleToFind === "blindagem" && (rowId.toLowerCase() === "blindagem-homens-incolor" || rowTitle.toLowerCase().indexOf("blindagem") >= 0))
            );
            if (matchesId || (!idToFind && matchesTitle)) {
              var candidateMeta = {
                updatedAtMs: parseSheetUpdatedAtMs_(serviceRow[12]),                isAuthoritativeTab: isAuthoritativeCatalogTabMatch_(rowId, rowCategory, sheetEntry.isDepilation)
              };
              if (!bestMatch || shouldPreferCatalogEntry_(bestMeta, candidateMeta)) {
                bestMatch = { id: rowId, title: rowTitle, category: rowCategory, price: rowPrice, active: isActive };
                bestMeta = candidateMeta;
              }
            }
          }
        }
        return bestMatch;
      }

      function findOfficialService(serviceId, serviceTitle) {
        return findOfficialServiceWithStatus(serviceId, serviceTitle, false);
      }

      var serviceKey = data.serviceId ? String(data.serviceId).trim() : "";
      var canonical = findOfficialService(serviceKey, data.serviceTitle);
      if (!canonical || !canonical.title || !isFinite(canonical.price) || canonical.price < 0) {
        return responseJSON({ status: "error", message: "Procedimento não encontrado, inativo ou com preço inválido no catálogo oficial. Nenhum agendamento foi gravado." });
      }

      var adminBookingOverride = resolveAdminBookingOverride_(data, e);
      if (adminBookingOverride.requested && !adminBookingOverride.authorized) {
        return responseJSON({
          status: "error",
          success: false,
          persisted: false,
          code: "ADMIN_AUTH_REQUIRED",
          message: adminBookingOverride.error
        });
      }
      var isAuthorizedAdminBooking = adminBookingOverride.authorized;
      var allowAdminClientOverlap = adminBookingOverride.allowClientOverlap;

      var rawAdditionalIds = Array.isArray(data.additionalServiceIds) ? data.additionalServiceIds : [];
      var canonicalAdditionalIds = [];
      var additionalItems = [];
      var additionalTitles = [];
      var additionalTotal = 0;
      var seenAdditionalIds = {};
      var mainAddonGroup = getServiceAddonGroup_(canonical);
      for (var ai = 0; ai < rawAdditionalIds.length; ai++) {
        var rawAdditionalId = String(rawAdditionalIds[ai] || "").trim();
        if (!rawAdditionalId) {
          return responseJSON({ status: "error", message: "Serviço adicional inválido ou duplicado." });
        }

        // Resolve official finishing add-ons (with safe canonicalization of legacy aliases like addon-gel)
        // or active standalone services from Google Sheets.
        var finishingAddon = resolveOfficialFinishingAddon_(rawAdditionalId, true);
        var additionalCanonical = null;
        if (finishingAddon) {
          var sheetOverride = findOfficialServiceWithStatus(finishingAddon.id, "", true);
          if (sheetOverride) {
            if (!sheetOverride.active || !isFinite(sheetOverride.price) || sheetOverride.price < 0) {
              return responseJSON({ status: "error", message: "Serviço adicional não encontrado, inativo ou com preço inválido no catálogo oficial: " + rawAdditionalId });
            }
            additionalCanonical = {
              id: sheetOverride.id,
              title: sheetOverride.title || finishingAddon.title,
              price: sheetOverride.price,
              active: true,
              isFinishingAddon: true,
              durationMinutes: Number(finishingAddon.durationMinutes || FINISHING_ADDON_DURATION_MINUTES)
            };
          } else {
            if (!finishingAddon.active || !isFinite(finishingAddon.price) || finishingAddon.price < 0) {
              return responseJSON({ status: "error", message: "Serviço adicional não encontrado, inativo ou com preço inválido no catálogo oficial: " + rawAdditionalId });
            }
            if (!mainAddonGroup || finishingAddon.eligibleGroups.indexOf(mainAddonGroup) === -1) {
              return responseJSON({ status: "error", message: "O adicional informado não é compatível com o procedimento principal selecionado: " + finishingAddon.title });
            }
            additionalCanonical = finishingAddon;
          }
        } else {
          additionalCanonical = findOfficialService(rawAdditionalId, "");
        }

        if (!additionalCanonical || !additionalCanonical.title || !isFinite(additionalCanonical.price) || additionalCanonical.price < 0) {
          return responseJSON({ status: "error", message: "Serviço adicional não encontrado, inativo ou com preço inválido no catálogo oficial: " + rawAdditionalId });
        }

        // Finishing add-ons are always deduplicated strictly by canonical ID (prevents legacy alias duplicates).
        // Authenticated admin bookings may repeat standalone catalog procedures (including the main procedure,
        // e.g. 2x Manicure e Pedicure Tradicional for mother + daughter).
        var canonicalAdditionalKey = String(additionalCanonical.id).toLowerCase();
        var allowRepeatForThisItem = Boolean(isAuthorizedAdminBooking && !additionalCanonical.isFinishingAddon);
        if (!allowRepeatForThisItem && (canonicalAdditionalKey === String(canonical.id).toLowerCase() || seenAdditionalIds[canonicalAdditionalKey])) {
          return responseJSON({ status: "error", message: "Serviço adicional inválido ou duplicado." });
        }
        seenAdditionalIds[canonicalAdditionalKey] = true;
        canonicalAdditionalIds.push(additionalCanonical.id);
        additionalItems.push(additionalCanonical);
        additionalTitles.push(additionalCanonical.title);
        additionalTotal += additionalCanonical.price;
      }

      var catalogReferencePrice = Math.round((canonical.price + additionalTotal) * 100) / 100;
      var referencePrice = catalogReferencePrice;
      var appliedDiscountAmount = 0;
      var adminPricingJson = "";

      if (isAuthorizedAdminBooking) {
        var hasCustomTotal = data.customTotalPrice !== undefined && data.customTotalPrice !== null && String(data.customTotalPrice).trim() !== "";
        var hasDiscountAmt = data.discountAmount !== undefined && data.discountAmount !== null && String(data.discountAmount).trim() !== "";
        if (hasCustomTotal) {
          var parsedCustomTotal = parseOfficialCurrencyNumber_(data.customTotalPrice);
          if (parsedCustomTotal === null || parsedCustomTotal <= 0) {
            return responseJSON({
              status: "error",
              success: false,
              persisted: false,
              code: "INVALID_PRICE",
              message: "O valor personalizado do pacote deve ser maior que zero."
            });
          }
          referencePrice = Math.round(parsedCustomTotal * 100) / 100;
          appliedDiscountAmount = Math.max(0, Math.round((catalogReferencePrice - referencePrice) * 100) / 100);
          adminPricingJson = buildPricingAdjustmentJson_(catalogReferencePrice, referencePrice, appliedDiscountAmount);
        } else if (hasDiscountAmt) {
          var parsedDiscountAmt = parseOfficialCurrencyNumber_(data.discountAmount);
          if (parsedDiscountAmt === null || parsedDiscountAmt < 0 || parsedDiscountAmt >= catalogReferencePrice) {
            return responseJSON({
              status: "error",
              success: false,
              persisted: false,
              code: "INVALID_PRICE",
              message: "O desconto informado é inválido ou maior/igual ao valor total dos procedimentos."
            });
          }
          if (parsedDiscountAmt > 0) {
            appliedDiscountAmount = Math.round(parsedDiscountAmt * 100) / 100;
            referencePrice = Math.max(0.01, Math.round((catalogReferencePrice - appliedDiscountAmount) * 100) / 100);
            adminPricingJson = buildPricingAdjustmentJson_(catalogReferencePrice, referencePrice, appliedDiscountAmount);
          }
        }
      }

      var bookingSettings = getAppSettingsData().settings || {};
      var bookingPaymentConfig = bookingSettings.PAYMENT_CONFIG && typeof bookingSettings.PAYMENT_CONFIG === "object" ? bookingSettings.PAYMENT_CONFIG : {};
      if (!String(bookingPaymentConfig.pixKey || "").trim() || !String(bookingPaymentConfig.pixBeneficiary || "").trim()) {
        return responseJSON({ status: "error", persisted: false, configurationError: true, message: "Os dados oficiais de Pix ainda não estão configurados. Nenhum agendamento foi gravado." });
      }
      var expectedServiceTitle = [canonical.title].concat(additionalTitles).join(" + ");
      var isBlindagemTitleMatch = (String(data.serviceTitle || "").trim().toLowerCase() === "blindagem" && canonical.id === "blindagem-homens-incolor" && canonicalAdditionalIds.length === 0);
      if (!isBlindagemTitleMatch && String(data.serviceTitle || "").trim().toLowerCase() !== expectedServiceTitle.toLowerCase()) {
        return responseJSON({ status: "error", message: "Os serviços informados não correspondem ao catálogo oficial." });
      }

      // Never trust browser-submitted prices on public bookings. On authorized admin bookings,
      // referencePrice reflects any validated package/discount adjustment above.
      if (data.servicePrice !== undefined && data.servicePrice !== null && String(data.servicePrice).trim() !== "") {
        var submittedPrice = parseOfficialCurrencyNumber_(data.servicePrice);
        if (submittedPrice === null || Math.abs(submittedPrice - referencePrice) > 0.01) {
          return responseJSON({
            status: "error",
            success: false,
            persisted: false,
            code: "INVALID_PRICE",
            message: "O valor informado diverge do preço oficial do catálogo. Nenhum agendamento foi gravado."
          });
        }
      }

      var configuredDepositPercent = Number(bookingPaymentConfig.depositAmount === undefined ? 40 : bookingPaymentConfig.depositAmount);
      var safeDepositPercent = (isFinite(configuredDepositPercent) && configuredDepositPercent > 0 && configuredDepositPercent <= 100) ? configuredDepositPercent : 40;
      var resolvedMode = data.paymentMode || "sinal_40";
      var expectedDeposit = resolvedMode === "pre_pagamento_100"
        ? Math.round(referencePrice * 100) / 100
        : Math.round(referencePrice * (safeDepositPercent / 100) * 100) / 100;
      var depositNum = Number(data.depositAmount);

      if (isNaN(depositNum) || !isFinite(depositNum) || depositNum <= 0) {
        return responseJSON({ status: "error", message: "Valor do sinal/pagamento inválido ou ausente." });
      }
      if (Math.abs(depositNum - expectedDeposit) > 0.01) {
        return responseJSON({
          status: "error",
          success: false,
          persisted: false,
          code: "INVALID_DEPOSIT_AMOUNT",
          message: "O valor do sinal informado diverge do preço oficial do catálogo. Nenhum agendamento foi gravado."
        });
      }

      depositNum = expectedDeposit;
      var serviceTitle = isBlindagemTitleMatch ? "Blindagem" : expectedServiceTitle;
      var balanceNum = resolvedMode === "pre_pagamento_100" ? 0 : Math.max(0, Math.round((referencePrice - depositNum) * 100) / 100);
      var amountFormatted = depositNum.toFixed(2).replace(".", ",");
      var balanceFormatted = balanceNum.toFixed(2).replace(".", ",");
      var paymentLabel = resolvedMode === "pre_pagamento_100" ? "Pré-pagamento Pix (100%)" : ("Sinal Pix (" + safeDepositPercent + "%)");

      // 8. Validação de data, horário e local no servidor (fuso oficial do estúdio)
      var bookingDate = data.date ? String(data.date).trim() : "";
      var bookingTime = data.time ? String(data.time).trim() : "";
      if (!bookingDate || !bookingTime) {
        return responseJSON({ status: "error", message: "Data ou horário do agendamento ausentes." });
      }

      var requestedDateKey = normalizeBookingDate(bookingDate);
      var requestedTimeKey = normalizeBookingTime(bookingTime);
      // The occupied interval includes the main service, any standalone additional procedures,
      // and +30 min per official finishing add-on.
      var requestedServiceDuration = getConfiguredServiceDurationMinutes(canonical.id, canonical.title);
      if (!requestedServiceDuration || requestedServiceDuration <= 0) {
        return responseJSON({ status: "error", success: false, persisted: false, message: "A duração oficial do procedimento não está configurada na planilha oficial. Entre em contato com o atelier." });
      }
      for (var durationIndex = 0; durationIndex < additionalItems.length; durationIndex++) {
        var additionalItem = additionalItems[durationIndex];
        if (additionalItem.isFinishingAddon) {
          requestedServiceDuration += Number(additionalItem.durationMinutes || FINISHING_ADDON_DURATION_MINUTES);
          continue;
        }
        var additionalDuration = getConfiguredServiceDurationMinutes(additionalItem.id, additionalItem.title);
        if (!additionalDuration || additionalDuration <= 0) {
          return responseJSON({ status: "error", success: false, persisted: false, message: "A duração oficial do procedimento não está configurada na planilha oficial. Entre em contato com o atelier." });
        }
        requestedServiceDuration += additionalDuration;
      }
      if (!isValidBookingDateKey(requestedDateKey)) {
        return responseJSON({ status: "error", message: "Data inválida. Use uma data real no formato AAAA-MM-DD." });
      }
      if (!isBookingDateInFutureOrToday(requestedDateKey)) {
        return responseJSON({ status: "error", message: "Não é possível agendar em uma data passada. Selecione hoje ou uma data futura." });
      }
      if (!isValidBookingTime(requestedTimeKey)) {
        return responseJSON({ status: "error", message: "Horário inválido. Use o formato HH:mm." });
      }

      var requestedProfId = normalizeProfessionalIdServer_(data.professionalId);
      if (isAuthorizedAdminBooking && adminBookingOverride.role === "professional" && requestedProfId !== adminBookingOverride.professionalId) {
        return responseJSON({
          status: "error",
          success: false,
          persisted: false,
          code: "FORBIDDEN_FOR_PROFESSIONAL",
          message: "Você só pode criar agendamentos na sua própria agenda."
        });
      }
      var bookingProfessional = resolveBookingProfessional_(requestedProfId);
      if (!bookingProfessional || (!isAuthorizedAdminBooking && bookingProfessional.active === false)) {
        return responseJSON({
          status: "error",
          success: false,
          persisted: false,
          code: "INVALID_PROFESSIONAL",
          message: "Profissional selecionada não encontrada ou inativa no momento."
        });
      }
      if (!isAuthorizedAdminBooking && bookingProfessional.allServices !== true && Array.isArray(bookingProfessional.serviceIds)) {
        var profServiceMatch = bookingProfessional.serviceIds.some(function(sid) {
          return String(sid || "").trim().toLowerCase() === String(canonical.id || "").trim().toLowerCase();
        });
        if (!profServiceMatch) {
          return responseJSON({
            status: "error",
            success: false,
            persisted: false,
            code: "SERVICE_NOT_AVAILABLE_FOR_PROFESSIONAL",
            message: "Este procedimento não está habilitado para " + bookingProfessional.name + ". Escolha outra profissional ou procedimento."
          });
        }
      }

      // Enforce persisted weekly hours, date/time blocks and Google Calendar busy events
      // on public bookings. Authenticated administrators creating manual bookings from
      // the admin panel may schedule regardless of closed hours, breaks or calendar blocks.
      if (!isAuthorizedAdminBooking) {
        var savedScheduleValidation = validateAgainstSavedSchedule(
          requestedDateKey, requestedTimeKey, requestedServiceDuration, bookingProfessional.id
        );
        if (!savedScheduleValidation.allowed) {
          return responseJSON({
            status: "error",
            success: false,
            persisted: false,
            conflict: true,
            code: "SLOT_UNAVAILABLE",
            message: savedScheduleValidation.message
          });
        }

        // Enforce minimum advance notice (30 min for Angélica; direct / 0 min for Angelina) in America/Sao_Paulo.
        var requiredLeadMinutes = getPublicBookingLeadMinutesForProfessional_(bookingProfessional.id);
        var minLeadValidation = validatePublicMinimumLeadTime_(
          requestedDateKey, requestedTimeKey, requiredLeadMinutes
        );
        if (!minLeadValidation.allowed) {
          return responseJSON({
            status: "error",
            success: false,
            persisted: false,
            conflict: true,
            code: "MIN_LEAD_TIME_NOT_MET",
            message: minLeadValidation.message
          });
        }

        // Final server-side check against the real Google Calendar immediately
        // before persistence (exclusive to Angélica unless professional has own calendar).
        var googleCalendarValidation = validateAgainstGoogleCalendar(
          requestedDateKey, requestedTimeKey, requestedServiceDuration, bookingProfessional.id
        );
        if (!googleCalendarValidation.allowed) {
          return responseJSON({
            status: "error",
            success: false,
            persisted: false,
            conflict: true,
            code: "SLOT_UNAVAILABLE",
            message: googleCalendarValidation.message
          });
        }
      }

      var location = data.appointmentLocation === undefined ? "salon" : String(data.appointmentLocation).trim();
      if (location !== "salon" && location !== "home") {
        return responseJSON({ status: "error", message: "Local de atendimento inválido." });
      }
      var homeAddress = data.homeAddress === undefined || data.homeAddress === null ? "" : String(data.homeAddress).trim();
      if (location === "home" && homeAddress.length < 8) {
        return responseJSON({ status: "error", message: "Informe o endereço completo para atendimento em domicílio." });
      }

      var sheet = getOfficialSheet();
      if (!sheet) {
        return responseJSON({ status: "error", message: "Aba 'Agendamentos' não encontrada na planilha oficial." });
      }

      // 9. Proteção anti-duplicidade atômica na planilha (Coluna J: ID Agendamento)
      ensureOptionalBookingHeaders(sheet);
      var bookingBlockProfMap = buildScheduleBlockProfessionalMap_();
      var existing = sheet.getDataRange().getValues();
      for (var i = 1; i < existing.length; i++) {
        var existingId = existing[i][9] ? String(existing[i][9]).trim() : "";
        if (existingId && existingId.toLowerCase() === rawId.toLowerCase()) {
          return responseJSON({
            status: "success",
            duplicate: true,
            persisted: true,
            emailSent: false,
            emailSuppressed: true,
            message: "Reserva " + rawId + " já confirmada anteriormente no Sheets.",
            appointmentId: rawId,
            existingAppointment: {
              id: existingId,
              clientName: String(existing[i][1] || ''),
              clientPhone: String(existing[i][2] || ''),
              clientEmail: String(existing[i][3] || ''),
              serviceTitle: String(existing[i][4] || ''),
              date: String(existing[i][5] || ''),
              time: String(existing[i][6] || ''),
              depositAmount: Number(existing[i][7] || 0),
              status: String(existing[i][8] || 'pendente_pix')
            }
          });
        }
        var existingStatus = String(existing[i][8] || 'pendente_pix').toLowerCase();
        var existingProfId = resolveEffectiveRowProfessionalId_(existing[i], bookingBlockProfMap);
        if (existingProfId !== bookingProfessional.id) continue;
        var existingDateKey = normalizeBookingDate(existing[i][5]);
        var existingTimeRaw = String(existing[i][6] || '').trim();
        var existingTimeKey = normalizeBookingTime(existingTimeRaw);
        var sameDate = requestedDateKey === existingDateKey;
        var requestedStart = timeToMinutes(requestedTimeKey);
        var requestedEnd = requestedStart + requestedServiceDuration;
        var allDayBlocked = existingStatus === 'bloqueado' && sameDate &&
          ['dia inteiro', 'dia todo', 'all day'].indexOf(existingTimeRaw.toLowerCase()) !== -1;
        var blockInterval = existingStatus === 'bloqueado' && sameDate ? parseBlockInterval(existingTimeRaw) : null;
        var slotBlocked = Boolean(blockInterval && intervalsOverlap(
          requestedStart, requestedEnd, blockInterval.start, blockInterval.end
        ));
        var activeBookingConflict = false;
        if (sameDate && ['cancelado', 'teste_sistema', 'bloqueado'].indexOf(existingStatus) === -1) {
          var existingStart = timeToMinutes(existingTimeKey);
          if (existingStart !== null) {
            var existingServiceId = String(existing[i][15] || '').trim();
            var existingServiceTitle = String(existing[i][4] || '').trim();
            var existingDuration = existingServiceId
              ? getServiceDurationMinutes(existingServiceId, '')
              : getServiceDurationMinutes('', existingServiceTitle);
            var existingAdditionalIds = [];
            try {
              existingAdditionalIds = existing[i][13] ? JSON.parse(String(existing[i][13])) : [];
            } catch (durationParseError) {
              existingAdditionalIds = [];
            }
            if (!Array.isArray(existingAdditionalIds)) existingAdditionalIds = [];
            for (var existingAdditionalIndex = 0; existingAdditionalIndex < existingAdditionalIds.length; existingAdditionalIndex++) {
              var existingAddId = String(existingAdditionalIds[existingAdditionalIndex] || "").trim();
              var existingFinishingAddon = resolveOfficialFinishingAddon_(existingAddId, true);
              if (existingFinishingAddon) {
                existingDuration = (existingDuration || 0) + Number(existingFinishingAddon.durationMinutes || FINISHING_ADDON_DURATION_MINUTES);
                continue;
              }
              var existingAdditionalDuration = getServiceDurationMinutes(existingAddId, "");
              if (existingAdditionalDuration) existingDuration = (existingDuration || 0) + existingAdditionalDuration;
            }
            if (existingDuration && existingDuration > 0) {
              activeBookingConflict = intervalsOverlap(
                requestedStart, requestedEnd, existingStart, existingStart + existingDuration
              );
            }
          }
        }
        var blockConflict = !isAuthorizedAdminBooking && (allDayBlocked || slotBlocked);
        if (blockConflict) {
          return responseJSON({
            status: "error",
            success: false,
            persisted: false,
            conflict: true,
            code: "SLOT_UNAVAILABLE",
            message: allDayBlocked
              ? "Esta data está bloqueada para atendimentos. Escolha outro dia."
              : "Este intervalo está bloqueado. Escolha outro horário."
          });
        }
        if (activeBookingConflict && (!isAuthorizedAdminBooking || !allowAdminClientOverlap)) {
          if (isAuthorizedAdminBooking) {
            var conflictClientName = String(existing[i][1] || "").trim();
            var conflictTimeDisplay = existingTimeKey || existingTimeRaw;
            return responseJSON({
              status: "error",
              success: false,
              persisted: false,
              conflict: true,
              clientOverlap: true,
              code: "CLIENT_OVERLAP",
              conflictingClientName: conflictClientName,
              conflictingTime: conflictTimeDisplay,
              conflictingService: existingServiceTitle,
              message: "Já existe um atendimento agendado neste horário" +
                (conflictClientName ? " (" + conflictClientName + " às " + conflictTimeDisplay + ")" : " (às " + conflictTimeDisplay + ")") +
                ". Confirme se deseja encaixar mesmo assim."
            });
          }
          return responseJSON({
            status: "error",
            success: false,
            persisted: false,
            conflict: true,
            code: "SLOT_UNAVAILABLE",
            message: "Este horário acabou de ser reservado. Por favor, escolha outro horário."
          });
        }
      }

      // Ensure additive columns exist before writing the appointment; preserve all existing columns.
      ensureOptionalBookingHeaders(sheet);
      // 10. Grava linha na aba oficial 'Agendamentos' (apenas após validação completa)
      sheet.appendRow([
        new Date(),
        clientName,
        clientPhone,
        data.clientEmail ? String(data.clientEmail).trim() : '',
        serviceTitle,
        bookingDate,
        bookingTime,
        depositNum,
        data.status || 'pendente_pix',
        rawId,
        data.notes ? String(data.notes).trim() : '',
        location,
        location === 'home' ? homeAddress : '',
        JSON.stringify(canonicalAdditionalIds),
        data.customRequest ? String(data.customRequest).trim() : '',
        canonical.id,
        data.clientBirthDate ? String(data.clientBirthDate).trim() : '',
        data.paymentMethod ? String(data.paymentMethod).trim() : '',
        data.recurrence ? JSON.stringify(data.recurrence) : '',
        '',
        '',
        adminPricingJson,
        bookingProfessional.id,
        bookingProfessional.name
      ]);

      SpreadsheetApp.flush();

      // 11. Disparo de e-mails para reserva real
      // Reservas E2E autorizadas gravam na planilha oficial mas suprimem estritamente e-mails e notificações
      var isE2EExecution = Boolean(
        data.action === "e2eTestBooking" ||
        data.isE2ETest === true ||
        data.isE2ETest === "true" ||
        rawId.indexOf("e2e-") === 0 ||
        rawId.indexOf("apt-e2e-") === 0
      );

      var emailSent = false;
      var emailError = null;
      var adminEmailSent = false;
      var clientEmailSent = false;
      var pushoverResult = { configured: false, sent: false, skipped: true };
      var errorsList = [];

      if (!isE2EExecution) {
        // 10.5 Salva automaticamente o telefone e dados cadastrais na aba 'Perfis de Clientes'
        upsertClientProfileFromBooking_({
          clientName: clientName,
          clientPhone: clientPhone,
          clientEmail: data.clientEmail ? String(data.clientEmail).trim() : "",
          clientBirthDate: data.clientBirthDate ? String(data.clientBirthDate).trim() : ""
        });

        // 11.0 Alarme repetitivo no iPhone via Pushover Emergency Priority (não bloqueia a gravação se falhar)
        pushoverResult = sendPushoverNewBookingAlarm_({
          clientName: clientName,
          clientPhone: clientPhone,
          serviceTitle: serviceTitle,
          date: bookingDate,
          time: bookingTime,
          depositFormatted: amountFormatted,
          appointmentId: rawId
        });

        // 11.1 Notificação administrativa para a responsável oficial (angelikm19@gmail.com)
        try {
          var recipient = "angelikm19@gmail.com";
          var subject = "Novo pré-agendamento — " + clientName + " — " + bookingDate + " às " + bookingTime;
          var body = "Olá Angélica,\n\nUm novo pré-agendamento foi realizado pelo site!\n\n" +
            "• Profissional: " + bookingProfessional.name + "\n" +
            "• Cliente: " + clientName + "\n" +
            "• Telefone: " + clientPhone + "\n" +
            (data.clientEmail ? "• E-mail: " + String(data.clientEmail).trim() + "\n" : "") +
            "• Procedimento: " + serviceTitle + " (R$ " + referencePrice.toFixed(2).replace(".", ",") + ")\n" +
            "• Data & Horário: " + bookingDate + " às " + bookingTime + "\n" +
            "• " + paymentLabel + ": R$ " + amountFormatted + "\n" +
            "• Saldo restante: R$ " + balanceFormatted + "\n" +
            "• ID da Reserva: " + rawId + "\n" +
            (data.notes ? "• Observações: " + String(data.notes).trim() + "\n\n" : "\n") +
            "Verifique o recebimento do Pix de R$ " + amountFormatted + " na sua conta bancária para validar o agendamento.";

          MailApp.sendEmail({
            to: recipient,
            replyTo: (data.clientEmail && isValidEmail(data.clientEmail)) ? String(data.clientEmail).trim() : "kontakt@alansmsolutions.com",
            subject: subject,
            body: body
          });
          adminEmailSent = true;
        } catch (mailErr) {
          errorsList.push("Admin: " + mailErr.toString());
        }

        // Use only configured business values; do not embed sample Pix keys or addresses in email templates.
        var emailSettings = getAppSettingsData().settings || {};
        var configuredPayment = emailSettings.PAYMENT_CONFIG && typeof emailSettings.PAYMENT_CONFIG === "object" ? emailSettings.PAYMENT_CONFIG : {};
        var configuredAddress = emailSettings.STUDIO_ADDRESS && typeof emailSettings.STUDIO_ADDRESS === "object" ? emailSettings.STUDIO_ADDRESS : {};
        var configuredWhatsApp = emailSettings.WHATSAPP_CONFIG && typeof emailSettings.WHATSAPP_CONFIG === "object" ? emailSettings.WHATSAPP_CONFIG : {};
        var officialPixKey = String(configuredPayment.pixKey || "").trim();
        var officialPixBeneficiary = String(configuredPayment.pixBeneficiary || "").trim();
        var officialStudioAddress = String(configuredAddress.fullAddress || "").trim();
        if (!officialStudioAddress) officialStudioAddress = [configuredAddress.street, configuredAddress.number, configuredAddress.neighborhood, configuredAddress.city, configuredAddress.state].map(function(value) { return String(value || "").trim(); }).filter(Boolean).join(", ");
        var officialWhatsAppDigits = String(configuredWhatsApp.phoneNumber || configuredWhatsApp.phone || configuredWhatsApp.number || "").replace(/\\D/g, "");
        var configuredWhatsAppLink = officialWhatsAppDigits ? "https://wa.me/" + officialWhatsAppDigits : "";
        var configuredPixText = officialPixKey ? "Chave Pix: " + officialPixKey + (officialPixBeneficiary ? " — Beneficiário: " + officialPixBeneficiary : "") : "A chave Pix oficial ainda não está configurada. Entre em contato com o espaço antes de efetuar o pagamento.";
        var configuredAddressText = officialStudioAddress ? "Endereço: " + officialStudioAddress : "";

        // 11.2 Confirmação automática para o e-mail da cliente (se informado e válido)
        var clientEmailRaw = data.clientEmail ? String(data.clientEmail).trim() : "";
        if (clientEmailRaw && isValidEmail(clientEmailRaw)) {
          try {
            var clientRecipient = clientEmailRaw;
            var clientSubject = "Recebemos seu pré-agendamento no Espaço Angélica do Carmo — ID: " + rawId;

            // Link estruturado do WhatsApp com parâmetros válidos e codificados
            var waDateMatch = String(bookingDate || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
            var waFormattedDate = waDateMatch ? (waDateMatch[3] + "/" + waDateMatch[2] + "/" + waDateMatch[1]) : String(bookingDate || "").trim();
            var waObservation = String(data.customRequest || "").trim();
            var waMessage = "Olá! Tudo bem?\n\n" +
              "Meu nome é " + clientName + " e acabei de realizar um agendamento pelo site do Espaço Angélica do Carmo Unhas\n\n" +
              "Procedimento: " + serviceTitle + "\n" +
              "Data: " + waFormattedDate + "\n" +
              "Horário: " + bookingTime + "\n\n" +
              "Observação: " + waObservation + "\n\n" +
              "Aguardo a confirmação do espaço. Desde já, agradeço pela atenção!";
            var waLink = configuredWhatsAppLink ? configuredWhatsAppLink + "?text=" + encodeURIComponent(waMessage) : "";

            var clientBody = "Olá " + clientName + ",\n\n" +
              "Recebemos sua solicitação de pré-agendamento no Espaço Angélica do Carmo!\n\n" +
              "IMPORTANTE: Seu horário foi reservado temporariamente e o agendamento será confirmado definitivamente após a validação do recebimento do Pix pela Angélica.\n\n" +
              "Resumo da sua solicitação:\n" +
              "• Procedimento: " + serviceTitle + " (R$ " + referencePrice.toFixed(2).replace(".", ",") + ")\n" +
              "• Data & Horário: " + bookingDate + " às " + bookingTime + "\n" +
              "• " + paymentLabel + ": R$ " + amountFormatted + "\n" +
              "• Saldo restante a acertar no dia: R$ " + balanceFormatted + "\n" +
              "• ID da Reserva: " + rawId + "\n\n" +
              configuredPixText + "\\n\\n" +
              (waLink ? "Para agilizar a confirmação, envie o comprovante pelo WhatsApp:\\n" + waLink + "\\n\\n" : "") +
              (configuredAddressText ? configuredAddressText + "\\n\\n" : "") +
              "Agradecemos pela confiança!\\n" +
              "Espaço Angélica do Carmo";

            // Conteúdo HTML com escape rigoroso contra XSS e injeção
            var clientHtmlBody = "<div style=\"font-family: Arial, sans-serif; color: #49382E; line-height: 1.6; max-width: 600px;\">" +
              "<h2 style=\"color: #D4AF37;\">Espaço Angélica do Carmo</h2>" +
              "<p>Olá <strong>" + escapeHtml(clientName) + "</strong>,</p>" +
              "<p>Recebemos sua solicitação de pré-agendamento!</p>" +
              "<p style=\"background: #FFF8E7; padding: 12px; border-left: 4px solid #D4AF37; border-radius: 4px;\">" +
              "<strong>Atenção:</strong> Seu horário está reservado temporariamente e o agendamento será confirmado definitivamente após a validação do recebimento do Pix pela Angélica." +
              "</p>" +
              "<h3 style=\"border-bottom: 1px solid #E8D9B5; padding-bottom: 6px;\">Resumo do Agendamento</h3>" +
              "<ul>" +
              "<li><strong>Procedimento:</strong> " + escapeHtml(serviceTitle) + " (R$ " + escapeHtml(referencePrice.toFixed(2).replace(".", ",")) + ")</li>" +
              "<li><strong>Data e Horário:</strong> " + escapeHtml(bookingDate) + " às " + escapeHtml(bookingTime) + "</li>" +
              "<li><strong>" + escapeHtml(paymentLabel) + ":</strong> R$ " + escapeHtml(amountFormatted) + "</li>" +
              "<li><strong>Saldo restante no dia:</strong> R$ " + escapeHtml(balanceFormatted) + "</li>" +
              "<li><strong>ID da Reserva:</strong> <code>" + escapeHtml(rawId) + "</code></li>" +
              "</ul>" +
              "<p><strong>Dados Pix:</strong> " + escapeHtml(configuredPixText) + "</p>" +
              (waLink ? "<p style=\"margin: 24px 0;\"><a href=\"" + escapeHtml(waLink) + "\" style=\"background-color: #25D366; color: #ffffff; padding: 12px 20px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;\">📲 Enviar Comprovante pelo WhatsApp</a></p>" : "") +
              (configuredAddressText ? "<p style=\"font-size: 13px; color: #786C63;\">" + escapeHtml(configuredAddressText) + "</p>" : "") +
              "</div>";

            MailApp.sendEmail({
              to: clientRecipient,
              replyTo: "kontakt@alansmsolutions.com",
              subject: clientSubject,
              body: clientBody,
              htmlBody: clientHtmlBody
            });
            clientEmailSent = true;
          } catch (clientErr) {
            errorsList.push("Cliente: " + clientErr.toString());
          }
        }
      }

      emailSent = adminEmailSent || clientEmailSent;
      if (errorsList.length > 0) {
        emailError = errorsList.join("; ");
      }

      return responseJSON({
        status: "success",
        persisted: true,
        duplicate: false,
        emailSent: emailSent,
        emailSuppressed: isE2EExecution ? true : false,
        emailError: emailError,
        pushoverSent: Boolean(pushoverResult && pushoverResult.sent),
        pushoverReceipt: pushoverResult && pushoverResult.receipt ? pushoverResult.receipt : undefined,
        pushoverError: pushoverResult && pushoverResult.error ? pushoverResult.error : undefined,
        message: isE2EExecution
          ? "Reserva de teste E2E gravada com sucesso no Sheets (e-mails e notificações suprimidos)."
          : "Reserva registrada com sucesso no Sheets.",
        appointmentId: rawId,
        professionalId: bookingProfessional.id,
        professionalName: bookingProfessional.name,
        serviceId: canonical.id,
        serviceTitle: serviceTitle,
        additionalServiceIds: canonicalAdditionalIds,
        totalPrice: referencePrice,
        servicePrice: "R$ " + referencePrice.toFixed(2).replace(".", ","),
        depositAmount: depositNum,
        durationMinutes: requestedServiceDuration
      });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return responseJSON({ status: "error", message: err.toString() });
  }
}

function normalizeBookingDate(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, "America/Sao_Paulo", "yyyy-MM-dd");
  }
  var text = String(value || "").trim();
  var iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) {
    return iso[1] + "-" + ("0" + Number(iso[2])).slice(-2) + "-" + ("0" + Number(iso[3])).slice(-2);
  }
  var dmy = text.match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})$/);
  if (dmy) {
    return dmy[3] + "-" + ("0" + Number(dmy[2])).slice(-2) + "-" + ("0" + Number(dmy[1])).slice(-2);
  }
  return text;
}

function isValidBookingDateKey(dateKey) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || ""))) return false;
  var parts = dateKey.split("-");
  var year = Number(parts[0]), month = Number(parts[1]), day = Number(parts[2]);
  var date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isBookingDateInFutureOrToday(dateKey) {
  var today = Utilities.formatDate(new Date(), "America/Sao_Paulo", "yyyy-MM-dd");
  return isValidBookingDateKey(dateKey) && dateKey >= today;
}

function getStudioNowDateAndMinutes_() {
  var now = new Date();
  var tz = typeof STUDIO_TIMEZONE !== "undefined" && STUDIO_TIMEZONE ? STUDIO_TIMEZONE : "America/Sao_Paulo";
  var todayKey = "";
  var nowTimeKey = "";
  try {
    todayKey = Utilities.formatDate(now, tz, "yyyy-MM-dd");
    nowTimeKey = Utilities.formatDate(now, tz, "HH:mm");
  } catch (e) {}

  if (!isValidBookingDateKey(todayKey) || !isValidBookingTime(nowTimeKey)) {
    try {
      var parts = new Intl.DateTimeFormat("en", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).formatToParts(now);
      var map = {};
      for (var i = 0; i < parts.length; i++) {
        map[parts[i].type] = parts[i].value;
      }
      var h = Number(map.hour === "24" ? "0" : map.hour);
      var m = Number(map.minute || "0");
      if (!isValidBookingDateKey(todayKey) && map.year && map.month && map.day) {
        todayKey = map.year + "-" + map.month + "-" + map.day;
      }
      if (!isValidBookingTime(nowTimeKey) && !isNaN(h) && !isNaN(m)) {
        nowTimeKey = ("0" + h).slice(-2) + ":" + ("0" + m).slice(-2);
      }
    } catch (intlErr) {}
  }

  var timeParts = isValidBookingTime(nowTimeKey) ? nowTimeKey.split(":") : ["00", "00"];
  return {
    dateKey: todayKey,
    minutesOfDay: Number(timeParts[0]) * 60 + Number(timeParts[1])
  };
}

function getPublicBookingLeadMinutesForProfessional_(professionalId) {
  var pid = normalizeProfessionalIdServer_(professionalId);
  if (pid === "angelina") {
    return ANGELINA_PUBLIC_BOOKING_LEAD_MINUTES;
  }
  return MIN_PUBLIC_BOOKING_LEAD_MINUTES;
}

function validatePublicMinimumLeadTime_(requestedDateKey, requestedTimeKey, minLeadMinutes) {
  var lead = typeof minLeadMinutes === "number" && isFinite(minLeadMinutes)
    ? minLeadMinutes
    : MIN_PUBLIC_BOOKING_LEAD_MINUTES;
  if (!isValidBookingDateKey(requestedDateKey) || !isValidBookingTime(requestedTimeKey)) {
    return {
      allowed: false,
      message: "Data ou horário inválido para validação de antecedência mínima."
    };
  }
  var nowStudio = getStudioNowDateAndMinutes_();
  if (!isValidBookingDateKey(nowStudio.dateKey)) {
    return { allowed: true };
  }
  var todayParts = nowStudio.dateKey.split("-");
  var reqParts = requestedDateKey.split("-");
  var todayUtc = Date.UTC(Number(todayParts[0]), Number(todayParts[1]) - 1, Number(todayParts[2]));
  var reqUtc = Date.UTC(Number(reqParts[0]), Number(reqParts[1]) - 1, Number(reqParts[2]));
  var dayDiff = Math.round((reqUtc - todayUtc) / 86400000);

  if (dayDiff > 1) {
    return { allowed: true };
  }
  var reqTimeParts = requestedTimeKey.split(":");
  var reqMinutes = Number(reqTimeParts[0]) * 60 + Number(reqTimeParts[1]);
  var minutesUntilSlot = dayDiff * 1440 + reqMinutes - nowStudio.minutesOfDay;
  if (lead <= 0) {
    if (minutesUntilSlot <= 0) {
      return {
        allowed: false,
        minutesUntilSlot: minutesUntilSlot,
        message: "Este horário já passou. Por favor, escolha um horário futuro ou outra data."
      };
    }
    return { allowed: true, minutesUntilSlot: minutesUntilSlot };
  }
  if (minutesUntilSlot < lead) {
    return {
      allowed: false,
      minutesUntilSlot: minutesUntilSlot,
      message: "Agendamentos online exigem pelo menos " + lead + " minutos de antecedência. Por favor, escolha um horário mais tarde ou outra data."
    };
  }
  return { allowed: true, minutesUntilSlot: minutesUntilSlot };
}

function isValidBookingTime(timeKey) {
  if (!/^\d{2}:\d{2}$/.test(String(timeKey || ""))) return false;
  var parts = timeKey.split(":");
  return Number(parts[0]) >= 0 && Number(parts[0]) <= 23 &&
    Number(parts[1]) >= 0 && Number(parts[1]) <= 59;
}

function normalizeBookingTime(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, Session.getScriptTimeZone() || "America/Sao_Paulo", "HH:mm");
  }
  var text = String(value || "").trim();
  // Accept both browser/localized formats (13:30, 13.30, 9.30, 13h30, 13:30:00) and
  // normalize to the canonical HH:mm value used by Sheets and Calendar.
  var match = text.match(/^(\d{1,2})\s*[:.hH]\s*(\d{2})(?:[:.]\d{2})?$/);
  if (!match) return text;
  var hours = Number(match[1]);
  var minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return text;
  return ("0" + hours).slice(-2) + ":" + ("0" + minutes).slice(-2);
}

function parseRowRecurrenceJson_(rawValue) {
  try {
    var text = String(rawValue || "").trim();
    if (!text) return null;
    var parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (e) {
    return null;
  }
}

function computeRecurringUpcomingDatesServer_(baseDateKey, rec) {
  if (!rec || !isValidBookingDateKey(baseDateKey)) return [];
  if (Array.isArray(rec.upcomingDates) && rec.upcomingDates.length > 0) {
    return rec.upcomingDates.map(function(d) { return normalizeBookingDate(d) || String(d || "").trim(); }).filter(Boolean);
  }
  var totalSessions = Number(rec.totalSessions || 2);
  if (!isFinite(totalSessions) || totalSessions < 2) totalSessions = 2;
  var parts = baseDateKey.split("-");
  var baseYear = Number(parts[0]);
  var baseMonth = Number(parts[1]);
  var baseDay = Number(parts[2]);
  var baseUtc = Date.UTC(baseYear, baseMonth - 1, baseDay, 12, 0, 0);
  var freqType = rec.recurrenceType || rec.frequencyDays || 7;
  var isMonthly = freqType === "monthly" || Number(freqType) === 30;
  var isBiweekly = freqType === "biweekly" || Number(freqType) === 14 || Number(freqType) === 15;
  var intervalDays = isBiweekly ? (typeof freqType === "number" ? freqType : 14) : (freqType === "weekly" ? 7 : (Number(freqType) > 0 ? Number(freqType) : 7));
  var out = [];
  for (var i = 1; i < totalSessions; i++) {
    if (isMonthly) {
      var targetMonthIndex = (baseMonth - 1) + i;
      var targetYear = baseYear + Math.floor(targetMonthIndex / 12);
      var targetMonth = (targetMonthIndex % 12) + 1;
      var maxDays = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
      var clampedDay = Math.min(baseDay, maxDays);
      out.push(targetYear + "-" + ("0" + targetMonth).slice(-2) + "-" + ("0" + clampedDay).slice(-2));
    } else {
      var nextDate = new Date(baseUtc + i * intervalDays * 86400000);
      out.push(nextDate.toISOString().slice(0, 10));
    }
  }
  return out;
}

function findRecurringParentRowIndex_(rows, rawId, targetSeriesId) {
  var recIdMatch = /^(.+)-rec-(\d+)$/i.exec(String(rawId || "").trim());
  var baseIdLower = recIdMatch ? recIdMatch[1].toLowerCase() : "";
  var seriesLower = String(targetSeriesId || "").trim().toLowerCase();
  for (var r = 1; r < rows.length; r++) {
    var candidateId = String(rows[r][9] || "").trim().toLowerCase();
    if (baseIdLower && candidateId === baseIdLower) {
      return r + 1;
    }
    if (seriesLower) {
      var candidateRec = parseRowRecurrenceJson_(rows[r][18]);
      if (candidateRec && String(candidateRec.seriesId || "").trim().toLowerCase() === seriesLower) {
        var sess = Number(candidateRec.currentSession || 1);
        if (sess === 1) return r + 1;
      }
    }
  }
  return -1;
}

function buildServicePriceLookup_() {
  var byId = {};
  var byTitle = {};
  try {
    var cat = getOfficialServicesCatalogueResponse();
    var svcs = cat && Array.isArray(cat.services) ? cat.services : [];
    for (var s = 0; s < svcs.length; s++) {
      var svc = svcs[s];
      if (!svc) continue;
      var p = parseOfficialCurrencyNumber_(svc.price);
      if (p === null || !isFinite(p) || p < 0) continue;
      if (svc.id) byId[String(svc.id).trim().toLowerCase()] = p;
      if (svc.title) byTitle[String(svc.title).trim().toLowerCase()] = p;
    }
    var addons = cat && Array.isArray(cat.addons) ? cat.addons : [];
    for (var a = 0; a < addons.length; a++) {
      var ad = addons[a];
      if (!ad) continue;
      var ap = parseOfficialCurrencyNumber_(ad.price);
      if (ap === null || !isFinite(ap) || ap < 0) continue;
      if (ad.id) byId[String(ad.id).trim().toLowerCase()] = ap;
      if (ad.title) byTitle[String(ad.title).trim().toLowerCase()] = ap;
      if (Array.isArray(ad.legacyIds)) {
        for (var l = 0; l < ad.legacyIds.length; l++) {
          var alias = String(ad.legacyIds[l] || "").trim().toLowerCase();
          if (alias) byId[alias] = ap;
        }
      }
    }
  } catch (e) {}
  for (var f = 0; f < OFFICIAL_FINISHING_ADDONS.length; f++) {
    var fa = OFFICIAL_FINISHING_ADDONS[f];
    if (!fa || !fa.id) continue;
    var fk = String(fa.id).trim().toLowerCase();
    if (byId[fk] === undefined) byId[fk] = Number(fa.price || 0);
    if (fa.title && byTitle[String(fa.title).trim().toLowerCase()] === undefined) {
      byTitle[String(fa.title).trim().toLowerCase()] = Number(fa.price || 0);
    }
    if (Array.isArray(fa.legacyIds)) {
      for (var fl = 0; fl < fa.legacyIds.length; fl++) {
        var faAlias = String(fa.legacyIds[fl] || "").trim().toLowerCase();
        if (faAlias && byId[faAlias] === undefined) byId[faAlias] = Number(fa.price || 0);
      }
    }
  }
  return {
    resolveItem: function(id, title) {
      var idKey = String(id || "").trim().toLowerCase();
      if (idKey && byId[idKey] !== undefined) return byId[idKey];
      var titleKey = String(title || "").trim().toLowerCase();
      if (titleKey && byTitle[titleKey] !== undefined) return byTitle[titleKey];
      return null;
    },
    resolveTotal: function(mainId, fullTitle, additionalIds) {
      var rawTitle = String(fullTitle || "").trim();
      var segments = rawTitle ? rawTitle.split(/\s*\+\s*/).map(function(seg) { return seg.trim(); }).filter(Boolean) : [];
      var firstSegment = segments.length > 0 ? segments[0] : rawTitle;
      var mainPrice = this.resolveItem(mainId, rawTitle);
      if (mainPrice === null && firstSegment) {
        mainPrice = this.resolveItem("", firstSegment);
      }
      var addList = Array.isArray(additionalIds) ? additionalIds : [];
      if (mainPrice !== null) {
        var total = mainPrice;
        if (addList.length > 0) {
          for (var idx = 0; idx < addList.length; idx++) {
            var addPrice = this.resolveItem(addList[idx], "");
            if (addPrice !== null) total += addPrice;
          }
        } else if (segments.length > 1) {
          for (var segIdx = 1; segIdx < segments.length; segIdx++) {
            var segPrice = this.resolveItem("", segments[segIdx]);
            if (segPrice !== null) total += segPrice;
          }
        }
        return Math.round(total * 100) / 100;
      }
      if (segments.length > 1) {
        var segmentSum = 0;
        var matchedAny = false;
        for (var j = 0; j < segments.length; j++) {
          var sp = this.resolveItem("", segments[j]);
          if (sp !== null) {
            segmentSum += sp;
            matchedAny = true;
          }
        }
        if (matchedAny && segmentSum > 0) return Math.round(segmentSum * 100) / 100;
      }
      return null;
    }
  };
}

function fetchAppointmentsFromSheet(calendarSyncMeta, restrictToProfessionalId) {
  var sheet = getOfficialSheet();
  if (!sheet) {
    return responseJSON({ status: "error", message: "Aba 'Agendamentos' não encontrada na planilha oficial." });
  }

  var restrictedProfNorm = restrictToProfessionalId ? normalizeProfessionalIdServer_(restrictToProfessionalId) : "";
  var scheduleBlockProfById = buildScheduleBlockProfessionalMap_();
  var values = sheet.getDataRange().getValues();
  var durationLookup = buildServiceDurationLookup_();
  var priceLookup = buildServicePriceLookup_();
  var appointments = [];
  var tz = STUDIO_TIMEZONE;

  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    if (!row[9] && !row[1]) continue;
    var effectiveRowProfId = resolveEffectiveRowProfessionalId_(row, scheduleBlockProfById);
    if (restrictedProfNorm && effectiveRowProfId !== restrictedProfNorm) continue;

    var dateStr = row[5] instanceof Date ? Utilities.formatDate(row[5], tz, "dd/MM/yyyy") : String(row[5] || "");
    var timeStr = row[6] instanceof Date ? Utilities.formatDate(row[6], tz, "HH:mm") : String(row[6] || "");

    var mainDur = durationLookup.resolve(String(row[15] || ''), String(row[4] || ''));
    var totalDur = mainDur || 0;
    var addServiceIds = (function() { try { var parsed = JSON.parse(String(row[13] || '[]')); return Array.isArray(parsed) ? normalizeAdditionalServiceIdsForStorage_(parsed) : []; } catch (e) { return []; } })();
    if (Array.isArray(addServiceIds)) {
      for (var a = 0; a < addServiceIds.length; a++) {
        var rowFinishingAddon = resolveOfficialFinishingAddon_(String(addServiceIds[a] || ''), true);
        if (rowFinishingAddon) {
          totalDur += Number(rowFinishingAddon.durationMinutes || FINISHING_ADDON_DURATION_MINUTES);
          continue;
        }
        var aDur = durationLookup.resolve(String(addServiceIds[a] || ''), '');
        if (aDur) totalDur += aDur;
      }
    }
    var resolvedTotalPrice = priceLookup.resolveTotal(String(row[15] || ''), String(row[4] || ''), addServiceIds);
    var pricingAdjustment = parsePricingAdjustmentJson_(row[21]);
    var effectiveTotalPrice = resolvedTotalPrice;
    var originalPriceVal = undefined;
    var discountAmountVal = undefined;
    var customTotalPriceVal = undefined;
    if (pricingAdjustment && pricingAdjustment.customTotalPrice !== null && pricingAdjustment.customTotalPrice > 0) {
      effectiveTotalPrice = pricingAdjustment.customTotalPrice;
      customTotalPriceVal = pricingAdjustment.customTotalPrice;
      originalPriceVal = pricingAdjustment.catalogTotalPrice || (resolvedTotalPrice !== null && resolvedTotalPrice > 0 ? resolvedTotalPrice : undefined);
      if (pricingAdjustment.discountAmount > 0) {
        discountAmountVal = pricingAdjustment.discountAmount;
      } else if (originalPriceVal && originalPriceVal > effectiveTotalPrice) {
        discountAmountVal = Math.round((originalPriceVal - effectiveTotalPrice) * 100) / 100;
      }
    }
    var resolvedPriceFormatted = effectiveTotalPrice !== null && effectiveTotalPrice > 0
      ? ("R$ " + effectiveTotalPrice.toFixed(2).replace(".", ","))
      : undefined;
    var rawClientName = String(row[1] || '').trim();
    var resolvedClientName = rawClientName;
    if (rawClientName.toLowerCase() === 'kristine') resolvedClientName = 'Kristine Sorensen';
    if (rawClientName.toLowerCase() === 'josefina') resolvedClientName = 'Josefina Calderón';
    var durationFormatted = totalDur > 0 ? (totalDur + ' min') : '';
    var calendarEventId = String(row[19] || '').trim();
    var rawRowProfId = normalizeProfessionalIdServer_(row[22]);
    var rowProfessionalId = effectiveRowProfId;
    var profObjForRow = rowProfessionalId !== rawRowProfId ? resolveBookingProfessional_(rowProfessionalId) : null;
    var rowProfessionalName = (profObjForRow && profObjForRow.name)
      ? String(profObjForRow.name)
      : (String(row[23] || '').trim() || (rowProfessionalId === 'angelica' ? 'Angélica do Carmo' : (rowProfessionalId === 'angelina' ? 'Angelina' : '')));

    appointments.push({
      id: String(row[9] || ('apt-sheet-' + i)),
      clientName: resolvedClientName,
      clientPhone: String(row[2] || ''),
      clientEmail: String(row[3] || ''),
      serviceTitle: String(row[4] || ''),
      servicePrice: resolvedPriceFormatted,
      totalPrice: effectiveTotalPrice !== null && effectiveTotalPrice > 0 ? effectiveTotalPrice : undefined,
      originalPrice: originalPriceVal,
      discountAmount: discountAmountVal,
      customTotalPrice: customTotalPriceVal,
      serviceDuration: durationFormatted,
      date: dateStr,
      time: timeStr,
      depositAmount: Number(row[7] || 0),
      status: String(row[8] || 'pendente_pix'),
      notes: String(row[10] || ''),
      appointmentLocation: String(row[11] || 'salon') === 'home' ? 'home' : 'salon',
      homeAddress: String(row[12] || '') || undefined,
      additionalServiceIds: addServiceIds,
      customRequest: String(row[14] || '') || undefined,
      serviceId: String(row[15] || '') || undefined,
      clientBirthDate: String(row[16] || '') || undefined,
      paymentMethod: String(row[17] || '') || undefined,
      calendarEventId: calendarEventId || undefined,
      professionalId: rowProfessionalId,
      professionalName: rowProfessionalName || undefined,
      recurrence: (function() {
        try {
          var recRaw = String(row[18] || '');
          if (!recRaw) return undefined;
          var parsed = JSON.parse(recRaw);
          return parsed && typeof parsed === 'object' ? parsed : undefined;
        } catch (e) {
          return undefined;
        }
      })()
    });
  }
  var lastBackgroundSync = null;
  try {
    var rawStatus = PropertiesService.getScriptProperties().getProperty("CFS_LAST_SYNC_STATUS");
    if (rawStatus) lastBackgroundSync = JSON.parse(rawStatus);
  } catch (e) {}
  var payload = {
    status: "success",
    appointments: appointments,
    total: appointments.length,
    lastBackgroundSync: lastBackgroundSync
  };
  if (calendarSyncMeta) payload.calendarSync = calendarSyncMeta;
  return responseJSON(payload);
}

function doGet(e) {
  try {
    if (!e || !e.parameter || Object.keys(e.parameter).length === 0 || e.parameter.action === "health") {
      return responseJSON({
        status: "ok",
        service: "espaco-angelica-apps-script",
        timestamp: new Date().toISOString()
      });
    }

    // O catálogo público é somente leitura e não exige token.
    // Qualquer outra ação GET continua protegida por autenticação.
    var getAuth = null;
    if (e.parameter.action !== "getServices") {
      var tokenProvided = e.parameter.token || e.parameter.authToken || e.parameter.key;
      getAuth = validateAuthorization(tokenProvided);
      if (!getAuth.valid) {
        return responseJSON({ status: "error", message: getAuth.error });
      }
    }

    if (e.parameter.action === "getServices") {
      return responseJSON(getOfficialServicesCatalogueResponse());
    }

    return fetchAppointmentsFromSheet(null, getAuth && getAuth.role === "professional" ? getAuth.professionalId : null);
  } catch (err) {
    return responseJSON({ status: "error", message: err.toString() });
  }
}

/**
 * Persistent schedule configuration.
 * Creates "Configuração da Agenda" on first use without changing existing tabs.
 * Rows use: Tipo | ID | Dados JSON | Atualizado em
 */
var SCHEDULE_CONFIG_SHEET = "Bloqueios e Disponibilidade";
var LEGACY_SCHEDULE_CONFIG_SHEET = "Configuração da Agenda";

function getOrCreateScheduleConfigSheet() {
  var ss = SpreadsheetApp.openById(TARGET_SPREADSHEET_ID);
  var sheet = ss.getSheetByName(SCHEDULE_CONFIG_SHEET);

  if (!sheet) {
    // Create the dedicated tab without modifying or deleting the legacy tab.
    sheet = ss.insertSheet(SCHEDULE_CONFIG_SHEET);
    sheet.getRange(1, 1, 1, 4).setValues([[
      "Tipo", "ID", "Dados JSON", "Atualizado em"
    ]]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, 4).setFontWeight("bold");
    sheet.setColumnWidth(1, 160);
    sheet.setColumnWidth(2, 220);
    sheet.setColumnWidth(3, 500);
    sheet.setColumnWidth(4, 180);

    // One-time, non-destructive migration: copy legacy rows into the new tab.
    // The original "Configuração da Agenda" tab is deliberately left untouched.
    var legacy = ss.getSheetByName(LEGACY_SCHEDULE_CONFIG_SHEET);
    if (legacy && legacy.getLastRow() > 1) {
      var legacyRows = legacy.getRange(2, 1, legacy.getLastRow() - 1, 4).getValues();
      var validRows = legacyRows.filter(function(row) {
        return String(row[0] || "").trim() && String(row[2] || "").trim();
      });
      if (validRows.length) {
        sheet.getRange(2, 1, validRows.length, 4).setValues(validRows);
      }
    }
  }

  return sheet;
}

function getScheduleConfigData() {
  var ss = SpreadsheetApp.openById(TARGET_SPREADSHEET_ID);
  var sheet = ss.getSheetByName(SCHEDULE_CONFIG_SHEET) || ss.getSheetByName(LEGACY_SCHEDULE_CONFIG_SHEET);
  var weeklySchedule = null;
  var blocks = [];
  if (!sheet) return { status: "success", weeklySchedule: weeklySchedule, blocks: blocks };
  var values = sheet.getDataRange().getValues();

  for (var i = 1; i < values.length; i++) {
    var type = String(values[i][0] || "").trim();
    var id = String(values[i][1] || "").trim();
    var raw = String(values[i][2] || "");
    if (!type || !raw) continue;

    var parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      console.error("Invalid schedule JSON on row " + (i + 1));
      continue;
    }

    if (type === "WEEKLY_SCHEDULE") weeklySchedule = parsed;
    if (type === "BLOCK" && id) blocks.push(parsed);
  }

  return {
    status: "success",
    weeklySchedule: weeklySchedule,
    blocks: blocks
  };
}

function saveWeeklyScheduleConfig(schedule) {
  if (!schedule || typeof schedule !== "object" || Array.isArray(schedule)) {
    throw new Error("Envie uma configuração semanal válida.");
  }

  var allowedDays = [
    "monday", "tuesday", "wednesday", "thursday",
    "friday", "saturday", "sunday"
  ];

  var normalizedDays = {};
  allowedDays.forEach(function(day) {
    var config = schedule[day];
    if (config === undefined) return;
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      throw new Error("Configuração inválida para " + day + ".");
    }

    if (config.open === true) {
      var rawDayIntervals = Array.isArray(config.intervals) && config.intervals.length > 0
        ? config.intervals
        : [{ openTime: String(config.openTime || ""), closeTime: String(config.closeTime || "") }];
      var normalizedDayIntervals = validateAndNormalizeScheduleIntervals_(rawDayIntervals, day);
      normalizedDays[day] = {
        open: true,
        openTime: normalizedDayIntervals[0].openTime,
        closeTime: normalizedDayIntervals[normalizedDayIntervals.length - 1].closeTime,
        intervals: normalizedDayIntervals
      };
    } else {
      normalizedDays[day] = {
        open: false,
        openTime: normalizeBookingTime(config.openTime) || "07:00",
        closeTime: normalizeBookingTime(config.closeTime) || "20:00",
        intervals: []
      };
    }
  });

  var hasExplicitDateOverrides = schedule.dateOverrides !== undefined;
  var normalizedDateOverrides = hasExplicitDateOverrides
    ? validateAndNormalizeDateOverrides_(schedule.dateOverrides)
    : null;

  var sheet = getOrCreateScheduleConfigSheet();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    var values = sheet.getDataRange().getValues();
    var foundRow = -1;
    var existingDateOverrides = [];
    for (var i = 1; i < values.length; i++) {
      if (String(values[i][0]) === "WEEKLY_SCHEDULE") {
        foundRow = i + 1;
        try {
          var existingParsed = JSON.parse(String(values[i][2] || "{}"));
          if (existingParsed && Array.isArray(existingParsed.dateOverrides)) {
            existingDateOverrides = existingParsed.dateOverrides;
          }
        } catch (parseExistingErr) {}
        break;
      }
    }

    var scheduleToSave = {};
    Object.keys(schedule).forEach(function(k) {
      scheduleToSave[k] = normalizedDays[k] !== undefined ? normalizedDays[k] : schedule[k];
    });
    scheduleToSave.dateOverrides = hasExplicitDateOverrides
      ? normalizedDateOverrides
      : existingDateOverrides;

    var row = ["WEEKLY_SCHEDULE", "weekly", JSON.stringify(scheduleToSave), new Date()];
    if (foundRow > 0) {
      sheet.getRange(foundRow, 1, 1, 4).setValues([row]);
    } else {
      sheet.appendRow(row);
    }

    return { status: "success", saved: true, weeklySchedule: scheduleToSave };
  } finally {
    lock.releaseLock();
  }
}

function saveScheduleBlock(block) {
  if (!block || typeof block !== "object" || Array.isArray(block)) {
    throw new Error("Envie um bloqueio válido.");
  }

  var date = String(block.date || "").trim();
  var id = String(block.id || "").trim();
  var allDay = block.allDay === true;
  var startTime = String(block.startTime || "").trim();
  var endTime = String(block.endTime || "").trim();

  if (!isValidBookingDateKey(date)) {
    throw new Error("Data do bloqueio inválida. Use AAAA-MM-DD.");
  }
  if (!id) id = Utilities.getUuid();

  if (!allDay) {
    if (!isValidBookingTime(startTime) ||
        !isValidBookingTime(endTime) ||
        timeToMinutes(endTime) <= timeToMinutes(startTime)) {
      throw new Error("Intervalo de horas inválido.");
    }
  }

  var record = {
    id: id,
    date: date,
    allDay: allDay,
    startTime: allDay ? "" : startTime,
    endTime: allDay ? "" : endTime,
    reason: String(block.reason || "").trim(),
    active: block.active !== false,
    professionalId: normalizeProfessionalIdServer_(block.professionalId),
    updatedAt: new Date().toISOString()
  };

  var sheet = getOrCreateScheduleConfigSheet();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    var values = sheet.getDataRange().getValues();
    for (var i = 1; i < values.length; i++) {
      if (String(values[i][0]) === "BLOCK" &&
          String(values[i][1]) === id) {
        sheet.getRange(i + 1, 1, 1, 4).setValues([[
          "BLOCK", id, JSON.stringify(record), new Date()
        ]]);
        return { status: "success", saved: true, block: record };
      }
    }

    sheet.appendRow(["BLOCK", id, JSON.stringify(record), new Date()]);
    return { status: "success", saved: true, block: record };
  } finally {
    lock.releaseLock();
  }
}

function deleteScheduleBlock(blockId, restrictToProfessionalId) {
  var id = String(blockId || "").trim();
  if (!id) throw new Error("ID do bloqueio obrigatório.");
  var restrictedProfNorm = restrictToProfessionalId ? normalizeProfessionalIdServer_(restrictToProfessionalId) : "";

  var sheet = getOrCreateScheduleConfigSheet();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    var values = sheet.getDataRange().getValues();
    for (var i = values.length - 1; i >= 1; i--) {
      if (String(values[i][0]) === "BLOCK" &&
          String(values[i][1]) === id) {
        if (restrictedProfNorm) {
          var existingBlockProfId = "angelica";
          try {
            var parsedBlock = JSON.parse(String(values[i][2] || "{}"));
            existingBlockProfId = normalizeProfessionalIdServer_(parsedBlock.professionalId);
          } catch (pbErr) {}
          if (existingBlockProfId !== restrictedProfNorm) {
            return {
              status: "error",
              deleted: false,
              code: "FORBIDDEN_FOR_PROFESSIONAL",
              message: "Você só pode remover bloqueios da sua própria agenda."
            };
          }
        }
        sheet.deleteRow(i + 1);
        return { status: "success", deleted: true, id: id };
      }
    }

    return { status: "success", deleted: false, notFound: true, id: id };
  } finally {
    lock.releaseLock();
  }
}


function getEmailStatusData() {
  try {
    return {
      status: "success",
      success: true,
      configured: true,
      sender: "kontakt@alansmsolutions.com",
      recipient: "angelikm19@gmail.com",
      remainingDailyQuota: MailApp.getRemainingDailyQuota(),
      mode: "Google Apps Script MailApp"
    };
  } catch (error) {
    return { status: "error", success: false, configured: false, message: "Autorize o serviço MailApp no projeto Apps Script: " + String(error) };
  }
}

function sendTestEmailNotification() {
  try {
    var recipient = "angelikm19@gmail.com";
    MailApp.sendEmail({
      to: recipient,
      subject: "[TESTE] Integração de e-mail — Espaço Angélica do Carmo",
      body: "Este é um teste solicitado pelo painel administrativo. Nenhum agendamento ou cliente foi criado.",
      name: "Espaço Angélica do Carmo",
      replyTo: "kontakt@alansmsolutions.com"
    });
    return { status: "success", success: true, emailSent: true, recipient: recipient, message: "E-mail de teste enviado pelo Google Apps Script." };
  } catch (error) {
    return { status: "error", success: false, emailSent: false, message: String(error) };
  }
}

function sendAdminEmailNotification(data) {
  var recipient = String(data.toEmail || "").trim();
  if (!isValidEmail(recipient)) return { status: "error", success: false, emailSent: false, message: "O e-mail de destino não é válido." };
  var clientName = String(data.clientName || "").trim();
  var serviceTitle = String(data.serviceTitle || "Procedimento").trim();
  var date = String(data.date || "").trim();
  var time = String(data.time || "").trim();
  if (!clientName || !date || !time) return { status: "error", success: false, emailSent: false, message: "Nome da cliente, data e horário são obrigatórios." };

  var subject = "Confirmação de agendamento — Espaço Angélica do Carmo";
  var textBody = "Olá, " + clientName + "!\n\n" +
    "Segue a confirmação do seu atendimento no Espaço Angélica do Carmo.\n\n" +
    "Procedimento: " + serviceTitle + "\n" +
    "Data: " + date + "\n" +
    "Horário: " + time + "\n" +
    (data.servicePrice ? "Valor: " + String(data.servicePrice) + "\n" : "") +
    (data.depositAmount !== undefined ? "Sinal: R$ " + formatWhatsAppBRL(data.depositAmount) + "\n" : "") +
    "\nEm caso de dúvidas ou necessidade de alteração, entre em contato com o atelier.\n\n" +
    "Espaço Angélica do Carmo";
  var htmlBody = "<div style=\"font-family:Arial,sans-serif;color:#49382e;line-height:1.6\">" +
    "<h2>Confirmação de agendamento</h2><p>Olá, <strong>" + escapeHtml(clientName) + "</strong>!</p>" +
    "<p>Segue a confirmação do seu atendimento no Espaço Angélica do Carmo.</p>" +
    "<ul><li><strong>Procedimento:</strong> " + escapeHtml(serviceTitle) + "</li>" +
    "<li><strong>Data:</strong> " + escapeHtml(date) + "</li><li><strong>Horário:</strong> " + escapeHtml(time) + "</li>" +
    (data.servicePrice ? "<li><strong>Valor:</strong> " + escapeHtml(String(data.servicePrice)) + "</li>" : "") +
    "</ul><p>Em caso de dúvidas ou necessidade de alteração, entre em contato com o atelier.</p></div>";
  try {
    MailApp.sendEmail({
      to: recipient,
      subject: subject,
      body: textBody,
      htmlBody: htmlBody,
      name: "Espaço Angélica do Carmo",
      replyTo: "kontakt@alansmsolutions.com"
    });
    return { status: "success", success: true, emailSent: true, recipient: recipient, message: "E-mail enviado pelo Google Apps Script." };
  } catch (error) {
    return { status: "error", success: false, emailSent: false, message: "Falha ao enviar e-mail: " + String(error) };
  }
}

var ANGELICA_CALENDAR_REDIRECT_URI_ = "https://script.google.com/macros/s/AKfycbysNBMLthA_GvAZJR1irBGcS-3Lspbfz0NIsvz0P2ax6jzE4M01RwVJ0za6zFsq8bGojw/exec";
var ANGELICA_CALENDAR_ID_ = "angelikm19@gmail.com";
var ANGELICA_CALENDAR_SCOPES_ = [
  "https://www.googleapis.com/auth/calendar.events.freebusy",
  "https://www.googleapis.com/auth/calendar.events"
];

function getAngelicaCalendarOAuthConfig_() {
  var props = PropertiesService.getScriptProperties();
  var clientId = String(props.getProperty("GOOGLE_OAUTH_CLIENT_ID") || "").trim();
  var clientSecret = String(props.getProperty("GOOGLE_OAUTH_CLIENT_SECRET") || "").trim();
  if (!clientId || !clientSecret) {
    throw new Error("OAuth configuration missing. Check GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET in Script Properties.");
  }
  return { clientId: clientId, clientSecret: clientSecret };
}

/** Run from the Apps Script editor and send the returned URL to Angélica. */
function getCalendarAuthorizationUrl() {
  var config = getAngelicaCalendarOAuthConfig_();
  var state = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
  CacheService.getScriptCache().put("ANGELICA_CALENDAR_OAUTH_STATE", state, 600);
  var params = {
    client_id: config.clientId,
    redirect_uri: ANGELICA_CALENDAR_REDIRECT_URI_,
    response_type: "code",
    scope: ANGELICA_CALENDAR_SCOPES_.join(" "),
    access_type: "offline",
    prompt: "consent select_account",
    include_granted_scopes: "true",
    state: state
  };
  var query = Object.keys(params).map(function(key) {
    return encodeURIComponent(key) + "=" + encodeURIComponent(params[key]);
  }).join("&");
  var url = "https://accounts.google.com/o/oauth2/v2/auth?" + query;
  Logger.log("ANGELICA CALENDAR AUTHORIZATION URL:");
  Logger.log(url);
  return url;
}

/** OAuth callback routed from doGet(e); consumes one-time state before exchange. */
function handleAngelicaCalendarOAuthCallback_(e) {
  var params = e.parameter || {};
  if (params.error) {    return HtmlService.createHtmlOutput("<h2>Authorization not completed</h2><p>Google returned: " + escapeHtml(params.error) + "</p>You may close this window.");
  }
  var cache = CacheService.getScriptCache();
  var expectedState = cache.get("ANGELICA_CALENDAR_OAUTH_STATE");
  cache.remove("ANGELICA_CALENDAR_OAUTH_STATE");
  if (!expectedState || !params.state || params.state !== expectedState) {
    return HtmlService.createHtmlOutput("<h2>Authorization expired</h2><p>Please request a new authorization link from the administrator.</p>");
  }
  if (!params.code) {
    return HtmlService.createHtmlOutput("<h2>Authorization failed</h2><p>Google did not return an authorization code.</p>");
  }
  try {
    var config = getAngelicaCalendarOAuthConfig_();
    var response = UrlFetchApp.fetch("https://oauth2.googleapis.com/token", {
      method: "post",
      payload: {
        code: String(params.code),
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: ANGELICA_CALENDAR_REDIRECT_URI_,
        grant_type: "authorization_code"
      },
      muteHttpExceptions: true
    });
    var status = response.getResponseCode();
    var tokenData = JSON.parse(response.getContentText() || "{}");
    if (status < 200 || status >= 300 || !tokenData.access_token) {
      console.error("Calendar OAuth token exchange failed. HTTP " + status + ": " + String(tokenData.error || "unknown_error") + " — " + String(tokenData.error_description || ""));
      return HtmlService.createHtmlOutput("<h2>Authorization could not be completed</h2><p>The token exchange failed. Please contact the administrator and request a fresh link.</p>");
    }
    if (!tokenData.refresh_token) {
      console.error("Calendar OAuth did not return a refresh token. Re-consent may be required.");
      return HtmlService.createHtmlOutput("<h2>Authorization incomplete</h2><p>Google did not provide offline access. Please request a new authorization link and approve access again.</p>");
    }
    var props = PropertiesService.getScriptProperties();
    props.setProperties({
      ANGELICA_CALENDAR_ACCESS_TOKEN: String(tokenData.access_token),
      ANGELICA_CALENDAR_REFRESH_TOKEN: String(tokenData.refresh_token),
      ANGELICA_CALENDAR_TOKEN_EXPIRES_AT: String(Date.now() + (Number(tokenData.expires_in || 3600) * 1000)),
      ANGELICA_CALENDAR_SCOPE: String(tokenData.scope || ANGELICA_CALENDAR_SCOPES_.join(" ")),
      ANGELICA_CALENDAR_TOKEN_TYPE: String(tokenData.token_type || "Bearer")
    }, false);
    return HtmlService.createHtmlOutput("<h2>Google Calendar connected successfully</h2><p>Angélica's Google Calendar authorization is saved securely.</p><p>No appointments or calendar events have been created or changed.</p>You may close this window.");
  } catch (err) {
    console.error("Calendar OAuth callback failed: " + String(err));
    return HtmlService.createHtmlOutput("<h2>Authorization failed</h2><p>An internal error occurred while completing authorization. Please request a new link.</p>");
  }
}

/** Returns connection metadata only; never returns access or refresh tokens. */
function getCalendarConnectionStatus() {
  var props = PropertiesService.getScriptProperties();
  var refreshToken = props.getProperty("ANGELICA_CALENDAR_REFRESH_TOKEN");
  var result = {
    service: "AngelicaCalendar",
    authorized: Boolean(refreshToken),
    status: refreshToken ? "Google Calendar authorized" : "Awaiting authorization",
    redirectUri: ANGELICA_CALENDAR_REDIRECT_URI_,
    scopes: ANGELICA_CALENDAR_SCOPES_
  };
  Logger.log(JSON.stringify(result, null, 2));
  return result;
}

/** Refreshes the stored access token for later read-only Calendar API checks. */
function getAngelicaCalendarAccessToken_() {
  var props = PropertiesService.getScriptProperties();
  var accessToken = props.getProperty("ANGELICA_CALENDAR_ACCESS_TOKEN");
  var expiresAt = Number(props.getProperty("ANGELICA_CALENDAR_TOKEN_EXPIRES_AT") || 0);
  if (accessToken && Date.now() < expiresAt - 60000) return accessToken;
  var refreshToken = props.getProperty("ANGELICA_CALENDAR_REFRESH_TOKEN");
  if (!refreshToken) throw new Error("Angélica's Google Calendar has not been authorized yet.");
  var config = getAngelicaCalendarOAuthConfig_();
  var response = UrlFetchApp.fetch("https://oauth2.googleapis.com/token", {
    method: "post",
    payload: {
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token"
    },
    muteHttpExceptions: true
  });
  var status = response.getResponseCode();
  var data = JSON.parse(response.getContentText() || "{}");
  if (status < 200 || status >= 300 || !data.access_token) {
    console.error("Calendar token refresh failed. HTTP " + status + ": " + String(data.error || "unknown_error"));
    throw new Error("Google Calendar authorization needs to be renewed.");
  }
  props.setProperties({
    ANGELICA_CALENDAR_ACCESS_TOKEN: String(data.access_token),
    ANGELICA_CALENDAR_TOKEN_EXPIRES_AT: String(Date.now() + (Number(data.expires_in || 3600) * 1000))
  }, false);
  return String(data.access_token);
}

function testSharedCalendarAccess() {
    var id = PropertiesService
        .getScriptProperties()
            .getProperty("GOOGLE_CALENDAR_ID");

              var calendar = CalendarApp.getCalendarById(id);

                if (!calendar) {
                    throw new Error("Calendário não encontrado ou sem permissão.");
                      }

                        Logger.log({
                            calendar: calendar.getName(),
                                calendarId: calendar.getId(),
                                    executionAccount: Session.getEffectiveUser().getEmail(),
                                        timezone: calendar.getTimeZone(),
                                            access: "OK"
                                              });
                                              
}
function testCalendarAndSheetReadAccess() {
    var calendarId = PropertiesService
        .getScriptProperties()
            .getProperty("GOOGLE_CALENDAR_ID");

              var calendar = CalendarApp.getCalendarById(calendarId);

                var spreadsheet = SpreadsheetApp.openById(
                    "1dB23gq_EiQtCT-TQcdEK1yHV0lk5X0TkkIZKbnqTRs0"
                      );

                        var sheet = spreadsheet.getSheetByName("Agendamentos");

                          if (!calendar) throw new Error("Calendário sem acesso.");
                            if (!sheet) throw new Error("Aba Agendamentos não encontrada.");

                              Logger.log(JSON.stringify({
                                  calendar: calendar.getId(),
                                      spreadsheet: spreadsheet.getName(),
                                          sheet: sheet.getName(),
                                              lastRow: sheet.getLastRow(),
                                                  lastColumn: sheet.getLastColumn(),
                                                      executionAccount: Session.getEffectiveUser().getEmail(),
                                                          readOnly: true
                                                            }, null, 2));
                                                            
}