package com.arkiv.player.resolver.contract;

import com.arkiv.player.resolver.contract.IExternalResolverCallback;

interface IExternalResolver {
    /** protocol: 1..64 chars [a-z0-9._-]+. ref: 1..2048 chars, opaque. At most one resolve() in flight per binding. */
    oneway void resolve(String protocol, String ref, IExternalResolverCallback callback);
    /** Best effort: whatever resolve() is running ends with onError("cancelled", ...). */
    oneway void cancel();
}
