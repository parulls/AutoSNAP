/** UTF-8 size of a JSON document the user writes or the server stores. */
export const JSON_DOCUMENT_BYTES = 1024 * 1024;

/**
 * AutoSNAP carries that document inside another JSON request.
 * Quotes and backslashes are escaped, so the HTTP body is larger than the
 * document. Two mebibytes leaves room for a full 1 MB document plus the envelope.
 */
export const JSON_RPC_BYTES = JSON_DOCUMENT_BYTES * 2;

export function jsonDocumentError(value: string, label = "JSON") {
  return Buffer.byteLength(value, "utf8") > JSON_DOCUMENT_BYTES ? `${label} maksimal 1 MB.` : null;
}
