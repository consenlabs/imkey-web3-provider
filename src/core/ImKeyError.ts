import { getAltStatusMessage } from '../errors'

export enum IMKEY_ERROR_CODES {
  WEBUSB_NOT_SUPPORTED = 'WEBUSB_NOT_SUPPORTED',
  DEVICE_NOT_FOUND = 'DEVICE_NOT_FOUND',
  USB_CHANNEL_OCCUPIED = 'USB_CHANNEL_OCCUPIED',
  COMMUNICATION_ERROR = 'COMMUNICATION_ERROR',
  PIN_NOT_VERIFIED = 'PIN_NOT_VERIFIED',
  IN_MENU_PAGE = 'IN_MENU_PAGE',
  WALLET_NOT_CREATED = 'WALLET_NOT_CREATED',
  APPLET_NOT_INSTALLED = 'APPLET_NOT_INSTALLED',
  APPLET_UPGRADE_REQUIRED = 'APPLET_UPGRADE_REQUIRED',
  USER_REJECTED = 'USER_REJECTED',
  INVALID_PARAMS = 'INVALID_PARAMS',
  ADDRESS_MISMATCH = 'ADDRESS_MISMATCH',
}

const codesByStatus: Record<string, IMKEY_ERROR_CODES> = {
  f003: IMKEY_ERROR_CODES.DEVICE_NOT_FOUND,
  f002: IMKEY_ERROR_CODES.USB_CHANNEL_OCCUPIED,
  f001: IMKEY_ERROR_CODES.COMMUNICATION_ERROR,
  f081: IMKEY_ERROR_CODES.PIN_NOT_VERIFIED,
  f080: IMKEY_ERROR_CODES.IN_MENU_PAGE,
  f000: IMKEY_ERROR_CODES.WALLET_NOT_CREATED,
  '6a82': IMKEY_ERROR_CODES.APPLET_NOT_INSTALLED,
  '6942': IMKEY_ERROR_CODES.APPLET_UPGRADE_REQUIRED,
  '6985': IMKEY_ERROR_CODES.APPLET_UPGRADE_REQUIRED,
  '6940': IMKEY_ERROR_CODES.USER_REJECTED,
  '6a80': IMKEY_ERROR_CODES.INVALID_PARAMS,
  '6a86': IMKEY_ERROR_CODES.INVALID_PARAMS,
  '6700': IMKEY_ERROR_CODES.INVALID_PARAMS,
}

export class ImKeyError extends Error {
  constructor(
    public readonly code: IMKEY_ERROR_CODES,
    message: string = code,
    // Lowercase hex, matching the existing TransportStatusError API.
    public readonly statusCode?: string,
    public readonly cause?: unknown,
  ) {
    super(message)
    this.name = 'ImKeyError'
  }

  static fromStatus(status: number | string, cause?: unknown): ImKeyError {
    const hex = status.toString(16).toLowerCase().replace(/^0x/, '')
    const code = codesByStatus[hex] || IMKEY_ERROR_CODES.COMMUNICATION_ERROR
    return new ImKeyError(
      code,
      (cause as Error)?.message || getAltStatusMessage(parseInt(hex, 16)),
      hex,
      cause,
    )
  }

  static from(error: unknown): ImKeyError {
    if (error instanceof ImKeyError) return error
    const e = error as {
      statusCode?: string | number
      name?: string
      message?: string
      code?: IMKEY_ERROR_CODES
    }
    // The root and Tron bundles may each contain a copy of this class.
    if (e?.name === 'ImKeyError' && Object.values(IMKEY_ERROR_CODES).includes(e.code)) {
      return new ImKeyError(e.code, e.message, e.statusCode?.toString(16), error)
    }
    if (e?.statusCode != null) return ImKeyError.fromStatus(e.statusCode, error)
    switch (e?.name) {
      case 'NotFoundError':
      case 'TransportOpenUserCancelled':
      case 'DisconnectedDevice':
        return ImKeyError.fromStatus(0xf003, error)
      case 'TransportRaceCondition':
      case 'TransportInterfaceNotAvailable':
        return ImKeyError.fromStatus(0xf002, error)
      case 'NotSupportedError':
        return new ImKeyError(IMKEY_ERROR_CODES.WEBUSB_NOT_SUPPORTED, e.message, undefined, error)
    }
    if (error === 'address not match')
      return new ImKeyError(IMKEY_ERROR_CODES.ADDRESS_MISMATCH, error, undefined, error)
    return new ImKeyError(
      IMKEY_ERROR_CODES.COMMUNICATION_ERROR,
      e?.message || String(error),
      undefined,
      error,
    )
  }
}
