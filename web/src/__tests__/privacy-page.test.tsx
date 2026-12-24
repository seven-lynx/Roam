/**
 * Privacy policy discloses the Sentry error reporting the web, extension and
 * Android surfaces send (RR-16).
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import PrivacyPage from '@/app/privacy/page';

describe('PrivacyPage', () => {
  it('discloses Sentry error reporting and the extension consent gate', () => {
    render(<PrivacyPage />);

    expect(screen.getByRole('heading', { name: /error reporting/i })).toBeInTheDocument();
    expect(screen.getByText(/masked session replay/i)).toBeInTheDocument();
    expect(screen.getByText(/Send error reports/i)).toBeInTheDocument();
    expect(screen.getByText(/website and the Android app report errors and crashes/i)).toBeInTheDocument();
  });

  it('lists Sentry as a sub-processor and dates the policy 23 December 2026', () => {
    render(<PrivacyPage />);

    const row = screen.getByText(/crash and error reporting, sampled performance traces and session replays/i);
    expect(row).toHaveTextContent(/Sentry \(Functional Software, Inc\.\)/);
    expect(screen.getByText(/23 December 2026/)).toBeInTheDocument();
  });
});
