package com.arkiv.player.resolver.contract;

interface IExternalResolverCallback {
    /** Zero or more times. percent: -1 = indeterminate, else 0..100. message: shown verbatim, trusted only as display text. */
    oneway void onProgress(int percent, String message);
    /** Exactly one of onResult/onError ends a resolve() call. */
    oneway void onResult(String resultJson);
    /** code: one of "unavailable","timeout","cancelled","unsupported","bad_response","other". */
    oneway void onError(String code, String message);
}
