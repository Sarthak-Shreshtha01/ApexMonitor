/** Names of the status codes APIs commonly return, for labels like "502 Bad Gateway". */
const NAMES: Record<number, string> = {
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  204: 'No Content',
  301: 'Moved Permanently',
  302: 'Found',
  304: 'Not Modified',
  307: 'Temporary Redirect',
  308: 'Permanent Redirect',
  400: 'Bad Request',
  401: 'Unauthorized',
  402: 'Payment Required',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  408: 'Request Timeout',
  409: 'Conflict',
  410: 'Gone',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Content',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
};

export function statusName(code: number): string {
  return NAMES[code] ?? (code >= 500 ? 'Server error' : code >= 400 ? 'Client error' : code >= 300 ? 'Redirect' : 'Success');
}

/** Who is likely at fault, in plain words: 5xx is the API, 4xx usually the caller. */
export function statusMeaning(code: number): string {
  if (code >= 500) return 'The API failed to handle the request.';
  if (code === 429) return 'The caller was rate limited.';
  if (code === 401 || code === 403) return 'The caller was not allowed in.';
  if (code === 404) return 'The caller asked for something that does not exist.';
  if (code >= 400) return 'The API rejected the request as invalid.';
  return '';
}
