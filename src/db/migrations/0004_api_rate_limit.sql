-- Requests per client per minute for the public API. The key is a hash, never a raw IP address.
CREATE TABLE api_rate_limit (
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  count integer NOT NULL,
  PRIMARY KEY (key, window_start)
);
