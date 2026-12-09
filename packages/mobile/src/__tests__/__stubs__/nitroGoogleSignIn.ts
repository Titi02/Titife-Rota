/**
 * Vitest Test Stub for react-native-nitro-google-signin
 * Provides a mock implementation of Nitro Google Sign-In for the Node test runner.
 */

export const statusCodes = {
  ONE_TAP_START_FAILED: 'ONE_TAP_START_FAILED',
  PLAY_SERVICES_NOT_AVAILABLE: 'PLAY_SERVICES_NOT_AVAILABLE',
  IN_PROGRESS: 'IN_PROGRESS',
  SIGN_IN_REQUIRED: 'SIGN_IN_REQUIRED',
  SIGN_IN_CANCELLED: 'SIGN_IN_CANCELLED',
  DEVELOPER_ERROR: 'DEVELOPER_ERROR',
  SIGN_OUT_FAILED: 'SIGN_OUT_FAILED',
  REVOKE_ACCESS_FAILED: 'REVOKE_ACCESS_FAILED',
} as const;

export class GoogleSignInError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'GoogleSignInError';
    this.code = code;
  }
}

export const GoogleOneTapSignIn = {
  configure: () => {},
  checkPlayServices: async () => {},
  signIn: async () => ({ type: 'noSavedCredentialFound' }),
  createAccount: async () => ({
    type: 'success',
    data: { idToken: 'mock-google-id-token', user: { email: 'test@example.com', name: 'Test User' } },
  }),
  presentExplicitSignIn: async () => ({
    type: 'success',
    data: { idToken: 'mock-google-id-token', user: { email: 'test@example.com', name: 'Test User' } },
  }),
  getCurrentUser: () => null,
  getTokens: async () => ({ idToken: 'mock-google-id-token', accessToken: 'mock-access-token' }),
  signOut: async () => {},
  revokeAccess: async () => {},
};

export function isSuccessResponse(res: any): res is { type: 'success'; data: any } {
  return res != null && res.type === 'success';
}

export function isCancelledResponse(res: any): boolean {
  return res != null && res.type === 'cancelled';
}

export function isNoSavedCredentialFoundResponse(res: any): boolean {
  return res != null && res.type === 'noSavedCredentialFound';
}
