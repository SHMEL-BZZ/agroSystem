/**
 * Test-only fault injection helpers for ValvesPage.
 * This module is imported only by Jest tests and is not imported by application code.
 * Faults are one-shot and disabled unless a test explicitly calls injectRejectedCall.
 */
export function injectRejectedCall(mockedApiMethod, error) {
    mockedApiMethod.mockRejectedValueOnce(error);
}

export function makeNetworkError(message = 'Synthetic network failure', code = 'ECONNREFUSED') {
    const error = new Error(message);
    error.code = code;
    return error;
}
