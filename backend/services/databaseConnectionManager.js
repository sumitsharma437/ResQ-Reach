const RETRY_DELAY_MIN_MS = 5000;
const RETRY_DELAY_MAX_MS = 60000;

const createDatabaseConnectionManager = ({
  connect,
  onConnected = async () => {},
  onError,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) => {
  let stopped = false;
  let timer = null;
  let retryDelayMs = RETRY_DELAY_MIN_MS;

  const attempt = async () => {
    if (stopped) return;

    try {
      await connect();
    } catch (error) {
      if (stopped) return;
      onError(error);
      timer = setTimer(() => {
        timer = null;
        void attempt();
      }, retryDelayMs);
      retryDelayMs = Math.min(retryDelayMs * 2, RETRY_DELAY_MAX_MS);
      return;
    }

    if (stopped) return;
    retryDelayMs = RETRY_DELAY_MIN_MS;
    try {
      await onConnected();
    } catch (error) {
      onError(error);
    }
  };

  return {
    start() {
      if (!stopped) void attempt();
    },
    stop() {
      stopped = true;
      if (timer) clearTimer(timer);
      timer = null;
    },
  };
};

module.exports = { createDatabaseConnectionManager };
