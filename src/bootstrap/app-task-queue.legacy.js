(function initAppTaskQueueFactory() {
  if (window.ShogaTaskQueueFactory) return;

  function createAsyncTaskQueue(options) {
    options = options || {};
    var onError = options.onError || function () {};
    var queue = [];
    var active = null;

    function process() {
      if (active) return active;
      active = Promise.resolve().then(async function () {
        while (queue.length > 0) {
          var task = queue.shift();
          try {
            if (!task.isValid()) {
              if (task.onCancel) await task.onCancel();
              continue;
            }
            await task.run();
          } catch (err) {
            try {
              onError(err);
            } catch (_) {
            }
          }
        }
      }).finally(function () {
        active = null;
        if (queue.length > 0) return process();
      });
      return active;
    }

    function enqueue(isValid, run, onCancel) {
      queue.push({ isValid: isValid, run: run, onCancel: onCancel });
      process();
    }

    return Object.freeze({ enqueue: enqueue, process: process });
  }

  window.ShogaTaskQueueFactory = Object.freeze({
    createAsyncTaskQueue: createAsyncTaskQueue,
  });
})();
