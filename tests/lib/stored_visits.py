"""The names the app keeps on a phone, as the checks of stored data need them, and fields of each visit (its
save state among them) read from outside the app.

Rules: these strings are data that exists on phones. They are spelled here and nowhere else in the checks of
       stored data, and they never change with the app's code.
"""
DATABASE_NAME = "pajaritos"
VISITS_STORE = "clips"
KEY_VALUE_STORE = "kv"
# A visit is written once, whole; what changes later is kept under this prefix plus the visit's id.
CHANGE_PREFIX = "cambio:"
SAVE_STATE_FIELD = "guardado"
NOT_SAVED = "false"
SAVED_TO_FOLDER, SAVED_TO_GALLERY, SHARED, DOWNLOADED = "carpeta", "fotos", "compartido", "descarga"
# A shared video may be in a chat and nowhere else, so it still waits to be saved.
WAITING_TO_BE_SAVED = (NOT_SAVED, SHARED)
# From v106 on: true when a visit is folded at the end of the list as unconfirmed, and who or what decided.
UNCONFIRMED_FIELD, CONFIRMATION_FIELD = "unconfirmed", "confirmation"
# When a visit started; and when the app, idle with its finder loaded, looked at a recent visit again: the time that
# second look began and the time it was done.
VISIT_TIME_FIELD = "fecha"
SECOND_LOOK_BEGAN_FIELD, SECOND_LOOK_DONE_FIELD = "revisada", "contada"

SETTINGS_KEY = "pajaritos"
COMMANDS_DONE_KEY = "pajaritos-ordenes"
RESUME_KEY = "pajaritos-reanudar"
# {finder id: milliseconds per look}, measured on the device while it watches.
FINDER_SPEED_KEY = "pajaritos-vel"
PERSON_MARKS_FIELD, NOT_A_BIRD_MARKS_FIELD = "ignoradas", "noAves"
PERSON_MARK_KIND = "gente"
COMMAND_FORGET, COMMAND_BUILT_IN_FINDER, COMMAND_UPDATE = "olvidar", "buscador-basico", "actualizar"

# Some fields of each visit as a page reads them: its record, with the later change laid over it. A field that is
# not there, or holds undefined, reads as the mark.
VISIT_FIELDS_SCRIPT = """async ([databaseName, visitsStore, keyValueStore, changePrefix, fields, absent]) => {
  const read = (holder, field) => holder[field] === undefined ? absent : holder[field];
  const known = await indexedDB.databases();
  if (!known.some(entry => entry.name === databaseName)) return {};
  const done = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const database = await done(indexedDB.open(databaseName));
  const states = {};
  if (database.objectStoreNames.contains(visitsStore)) {
    const transaction = database.transaction([visitsStore, keyValueStore]);
    const changes = transaction.objectStore(keyValueStore);
    const [visits, keys, values] = await Promise.all([done(transaction.objectStore(visitsStore).getAll()),
      done(changes.getAllKeys()), done(changes.getAll())]);
    for (const visit of visits) states[visit.id] = Object.fromEntries(fields.map(field => [field, read(visit, field)]));
    keys.forEach((key, index) => {
      const id = String(key).startsWith(changePrefix) ? String(key).slice(changePrefix.length) : null;
      const change = values[index];
      if (id === null || !(id in states)) return;
      for (const field of fields) if (field in change) states[id][field] = read(change, field);
    });
  }
  database.close();
  return states;
}"""


ABSENT = "(absent)"


def visit_fields(page, fields):
    """{visit id: {field: value}} for the given fields; a field a visit does not hold reads ABSENT."""
    names = [DATABASE_NAME, VISITS_STORE, KEY_VALUE_STORE, CHANGE_PREFIX, list(fields), ABSENT]
    return page.evaluate(VISIT_FIELDS_SCRIPT, names)


def save_states(page):
    """{visit id: save state}, both as text, as the page's String() writes them: a visit stored without a save
    state reads "undefined"."""
    return {visit: _as_text(fields[SAVE_STATE_FIELD])
            for visit, fields in visit_fields(page, [SAVE_STATE_FIELD]).items()}


def _as_text(value):
    if value == ABSENT:
        return "undefined"
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def newest_first(visit_ids):
    """The order of the cards on the visits tab: a visit's id is the time it started."""
    return sorted(visit_ids, key=int, reverse=True)
