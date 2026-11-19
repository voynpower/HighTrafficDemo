"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ConcurrencyStrategy = void 0;
var ConcurrencyStrategy;
(function (ConcurrencyStrategy) {
    ConcurrencyStrategy["NAIVE"] = "NAIVE";
    ConcurrencyStrategy["OPTIMISTIC"] = "OPTIMISTIC";
    ConcurrencyStrategy["PESSIMISTIC"] = "PESSIMISTIC";
    ConcurrencyStrategy["REDIS_LUA"] = "REDIS_LUA";
    ConcurrencyStrategy["BULLMQ_QUEUE"] = "BULLMQ_QUEUE";
})(ConcurrencyStrategy || (exports.ConcurrencyStrategy = ConcurrencyStrategy = {}));
