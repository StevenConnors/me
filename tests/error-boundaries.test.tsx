import { captureException } from '@sentry/nextjs';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import ErrorBoundary from '@/app/error';
import GlobalErrorBoundary from '@/app/global-error';

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('reports a route error and lets the visitor retry or go home', async () => {
  const error = new Error('Private route details');
  const reset = vi.fn();
  render(<ErrorBoundary error={error} reset={reset} />);

  await waitFor(() => expect(captureException).toHaveBeenCalledExactlyOnceWith(error));
  expect(screen.queryByText(error.message)).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Go home' })).toHaveAttribute('href', '/');
  expect(reset).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(reset).toHaveBeenCalledTimes(1);
});

it('reports a root error and lets the visitor retry without the root layout', async () => {
  const error = new Error();
  const reset = vi.fn();
  const iframe = document.body.appendChild(document.createElement('iframe'));
  const fallbackDocument = iframe.contentDocument;
  if (!fallbackDocument) throw new Error('Missing iframe document');
  render(<GlobalErrorBoundary error={error} reset={reset} />, {
    container: fallbackDocument,
    baseElement: fallbackDocument.documentElement,
  });

  await waitFor(() => expect(captureException).toHaveBeenCalledExactlyOnceWith(error));
  expect(fallbackDocument.documentElement.lang).toBe('en');
  expect(within(fallbackDocument.body).getByRole('heading', { name: 'Something went wrong' })).toBeTruthy();
  expect(reset).not.toHaveBeenCalled();
  const reload = vi.fn();
  vi.stubGlobal('window', new Proxy(window, {
    get: (target, property) => property === 'location' ? { reload } : Reflect.get(target, property, target),
  }));
  fireEvent.click(within(fallbackDocument.body).getByRole('button', { name: 'Try again' }));
  expect(reset).toHaveBeenCalledTimes(1);
  expect(reload).toHaveBeenCalledTimes(1);
  cleanup();
  iframe.remove();
});
