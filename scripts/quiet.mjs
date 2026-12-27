/**
 * Preloaded into every test process to mute `console.log`.
 *
 * Test files send their results to the runner as binary data on stdout. When other output is
 * mixed in, some Node.js versions sometimes fail with "Unable to deserialize cloned data".
 */
// eslint-disable-next-line no-console -- replaced, not called
console.log = () => {};
