'use strict';

const {Cron} = require('croner');

class ExportAutomation {
  constructor({enqueue, logger = console, debounceMs = 2000}) {
    this.enqueue = enqueue;
    this.logger = logger;
    this.debounceMs = debounceMs;
    this.enabled = false;
    this.closed = false;
    this.pending = null;
  }

  configure({autoPublish = false, schedule = '', timezone = 'UTC'} = {}) {
    const next = schedule ? new Cron(schedule, {timezone, paused: true}, () => this.trigger()) : null;
    this.cron?.stop();
    this.cron = next;
    this.enabled = autoPublish === true;
    this.cron?.resume();
  }

  changed() {
    if (!this.enabled || this.closed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.trigger(), this.debounceMs);
    this.timer.unref?.();
  }

  async trigger() {
    if (this.closed) return;
    if (this.pending) return this.pending;
    this.pending = Promise.resolve().then(() => this.enqueue()).catch(error => {
      this.logger.error(`Static export scheduling failed: ${error.message}`);
    }).finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  stop() {
    this.closed = true;
    clearTimeout(this.timer);
    this.cron?.stop();
  }
}

module.exports = {ExportAutomation};
