/**
 * A field of an app's table as the apps' save check and screens read it (checkApp's tables): its key is its label too,
 * and it isn't obsolete.
 * @param {string} id
 * @param {string} key
 * @param {string} type
 * @param {Record<string, unknown>} [options]
 */
export const field = (id, key, type, options = {}) => ({ id, key, label: key, type, options, obsolete: false });
