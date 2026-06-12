import axios from 'axios';

type ErrorResponseBody = {
  error?: unknown;
  message?: unknown;
  rawError?: unknown;
  code?: unknown;
};

function stringifyUnknown(value: unknown): string {
  if (value instanceof Error && value.message) return value.message;
  if (typeof value === 'string' && value.trim()) return value;
  if (value === undefined || value === null) return '';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function getErrorMessage(err: unknown, action: string): string {
  if (axios.isAxiosError<ErrorResponseBody>(err)) {
    const data = err.response?.data;
    const reason = stringifyUnknown(data?.message)
      || stringifyUnknown(data?.error)
      || stringifyUnknown(data?.rawError)
      || stringifyUnknown(err.response?.statusText)
      || stringifyUnknown(err.message)
      || stringifyUnknown(data);
    return reason ? `${action}：${reason}` : `${action}：${stringifyUnknown(err)}`;
  }

  const reason = stringifyUnknown(err);
  return reason ? `${action}：${reason}` : `${action}：未返回错误详情`;
}
