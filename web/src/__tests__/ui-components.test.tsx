/**
 * Tests for shared UI components (UI.tsx).
 * Verifies: Button, Input, Card, Spinner, LoadingPage, Avatar, Toast
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import {
  Button,
  Input,
  Card,
  Spinner,
  LoadingPage,
  Avatar,
  Toast,
} from '@/components/UI';

// ─── Spinner ───────────────────────────────────────────────────────────────────

describe('Spinner', () => {
  it('renders an accessible SVG indicator', () => {
    const { container } = render(<Spinner />);
    const svg = container.querySelector('svg');
    expect(svg).toBeInTheDocument();
    expect(svg).toHaveAttribute('fill', 'none');
    expect(svg).toHaveAttribute('viewBox', '0 0 24 24');
  });

  it('has the animate-spin class on its wrapper', () => {
    const { container } = render(<Spinner />);
    const wrapper = container.firstChild as HTMLElement;
    expect(wrapper).toHaveClass('animate-spin');
  });
});

// ─── LoadingPage ───────────────────────────────────────────────────────────────

describe('LoadingPage', () => {
  it('renders a full-height centered container', () => {
    const { container } = render(<LoadingPage />);
    const div = container.firstChild as HTMLElement;
    expect(div).toHaveClass('min-h-full', 'flex', 'items-center', 'justify-center');
  });

  it('contains a Spinner', () => {
    const { container } = render(<LoadingPage />);
    const svg = container.querySelector('svg');
    expect(svg).toBeInTheDocument();
  });
});

// ─── Card ──────────────────────────────────────────────────────────────────────

describe('Card', () => {
  it('renders children inside a styled container', () => {
    render(<Card><p data-testid="child">Hello</p></Card>);
    expect(screen.getByTestId('child')).toHaveTextContent('Hello');
  });

  it('merges additional className', () => {
    const { container } = render(<Card className="extra-class">Content</Card>);
    const div = container.firstChild as HTMLElement;
    expect(div).toHaveClass('extra-class');
  });

  it('renders without className prop', () => {
    const { container } = render(<Card>Content</Card>);
    expect(container.firstChild).toBeInTheDocument();
  });
});

// ─── Button ────────────────────────────────────────────────────────────────────

describe('Button', () => {
  it('renders children', () => {
    render(<Button>Click me</Button>);
    expect(screen.getByRole('button')).toHaveTextContent('Click me');
  });

  it('renders with default primary variant', () => {
    render(<Button>Primary</Button>);
    const btn = screen.getByRole('button');
    expect(btn).toHaveClass('btn-primary');
  });

  it('renders secondary variant', () => {
    render(<Button variant="secondary">Secondary</Button>);
    const btn = screen.getByRole('button');
    expect(btn).toHaveClass('btn-secondary');
  });

  it('renders danger variant', () => {
    render(<Button variant="danger">Delete</Button>);
    const btn = screen.getByRole('button');
    expect(btn).toHaveClass('btn-danger');
  });

  it('applies additional className', () => {
    render(<Button className="w-full">Full</Button>);
    const btn = screen.getByRole('button');
    expect(btn).toHaveClass('w-full');
  });

  it('passes standard button attributes', () => {
    render(<Button disabled type="submit" aria-label="Submit form">Go</Button>);
    const btn = screen.getByRole('button');
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('type', 'submit');
    expect(btn).toHaveAttribute('aria-label', 'Submit form');
  });

  it('fires onClick handler', async () => {
    const user = userEvent.setup();
    const onClick = jest.fn();
    render(<Button onClick={onClick}>Click</Button>);
    await user.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('does not fire onClick when disabled', async () => {
    const user = userEvent.setup();
    const onClick = jest.fn();
    render(<Button disabled onClick={onClick}>Click</Button>);
    await user.click(screen.getByRole('button'));
    expect(onClick).not.toHaveBeenCalled();
  });
});

// ─── Input ─────────────────────────────────────────────────────────────────────

describe('Input', () => {
  it('renders an input element', () => {
    render(<Input placeholder="Enter text" />);
    expect(screen.getByPlaceholderText('Enter text')).toBeInTheDocument();
  });

  it('renders a label when provided', () => {
    render(<Input label="Email" />);
    expect(screen.getByText('Email')).toBeInTheDocument();
    // label should be associated with the input via htmlFor
    const input = screen.getByRole('textbox');
    expect(input).toBeInTheDocument();
  });

  it('renders without a label', () => {
    render(<Input />);
    expect(screen.queryByRole('label')).not.toBeInTheDocument();
  });

  it('shows error message and red border when error is set', () => {
    render(<Input label="Name" error="Name is required" />);
    expect(screen.getByText('Name is required')).toBeInTheDocument();
    expect(screen.getByText('Name is required')).toHaveClass('text-danger');

    const input = screen.getByRole('textbox');
    expect(input).toHaveClass('field-error');
  });

  it('does not show error when error is not set', () => {
    render(<Input label="Name" />);
    expect(screen.queryByText(/required/i)).not.toBeInTheDocument();
  });

  it('passes standard input attributes', () => {
    render(
      <Input
        type="email"
        placeholder="you@example.com"
        maxLength={100}
        required
        data-testid="email-input"
      />
    );
    const input = screen.getByTestId('email-input');
    expect(input).toHaveAttribute('type', 'email');
    expect(input).toHaveAttribute('placeholder', 'you@example.com');
    expect(input).toHaveAttribute('maxLength', '100');
    expect(input).toBeRequired();
  });

  it('fires onChange', async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(<Input onChange={onChange} />);
    const input = screen.getByRole('textbox');
    await user.type(input, 'hello');
    expect(onChange).toHaveBeenCalled();
  });
});

// ── avatarPalette was removed with the gradient initial (#165 10.16); see procedural-avatar.test.tsx ──

// ─── Avatar ────────────────────────────────────────────────────────────────────

describe('Avatar', () => {
  it('draws the id-seeded mark instead of a letter', () => {
    const { container } = render(<Avatar name="Charlie" seed="user-1" />);
    const avatar = container.firstChild as HTMLElement;
    // The gradient initial is gone: the surface is the generated SVG, not a letter.
    expect(avatar.querySelector('svg')).not.toBeNull();
    expect(avatar.textContent).toBe('');
  });

  it('has no gradient-initial fallback for an empty name', () => {
    const { container } = render(<Avatar name="" />);
    const avatar = container.firstChild as HTMLElement;
    expect(avatar.querySelector('svg')).not.toBeNull();
    expect(avatar.className).not.toMatch(/bg-gradient-to-br/);
  });

  it('is stable for the same seed', () => {
    const a = render(<Avatar name="Dana" seed="user-7" />).container.firstChild as HTMLElement;
    const b = render(<Avatar name="Dana" seed="user-7" />).container.firstChild as HTMLElement;
    expect(a.innerHTML).toBe(b.innerHTML);
  });

  it('renders a Google picture as an img, and nothing else', () => {
    const { container } = render(
      <Avatar name="Dana" seed="user-7" url="https://lh3.googleusercontent.com/a/photo=1" />,
    );
    const avatar = container.firstChild as HTMLElement;
    expect(avatar.tagName).toBe('IMG');
    expect(avatar.getAttribute('src')).toBe('https://lh3.googleusercontent.com/a/photo=1');
    expect(avatar.getAttribute('alt')).toBe('Dana');
  });

  it('refuses a non-Google url and falls back to the mark', () => {
    const { container } = render(<Avatar name="Dana" seed="user-7" url="https://evil.example.com/a.png" />);
    const avatar = container.firstChild as HTMLElement;
    expect(avatar.tagName).not.toBe('IMG');
    expect(avatar.querySelector('svg')).not.toBeNull();
  });

  it('renders with default size md', () => {
    const { container } = render(<Avatar name="Dana" />);
    const avatar = container.firstChild as HTMLElement;
    expect(avatar).toHaveClass('w-10', 'h-10');
  });

  it('renders small size', () => {
    const { container } = render(<Avatar name="Eve" size="sm" />);
    const avatar = container.firstChild as HTMLElement;
    expect(avatar).toHaveClass('w-8', 'h-8');
  });

  it('renders large size', () => {
    const { container } = render(<Avatar name="Frank" size="lg" />);
    const avatar = container.firstChild as HTMLElement;
    expect(avatar).toHaveClass('w-16', 'h-16');
  });

  it('has rounded-full class for circle shape', () => {
    const { container } = render(<Avatar name="Grace" />);
    const avatar = container.firstChild as HTMLElement;
    expect(avatar).toHaveClass('rounded-full');
  });
});

// ─── Toast ─────────────────────────────────────────────────────────────────────

describe('Toast', () => {
  it('renders the message', () => {
    render(<Toast message="Item saved!" onDismiss={jest.fn()} />);
    expect(screen.getByText('Item saved!')).toBeInTheDocument();
  });

  it('renders error variant by default with red styling', () => {
    const { container } = render(<Toast message="Error occurred" onDismiss={jest.fn()} />);
    const toast = container.firstChild as HTMLElement;
    expect(toast).toHaveClass('toast-error');
  });

  it('renders success variant with green styling', () => {
    const { container } = render(<Toast message="Success!" variant="success" onDismiss={jest.fn()} />);
    const toast = container.firstChild as HTMLElement;
    expect(toast).toHaveClass('toast-ok');
  });

  it('renders info variant with blue styling', () => {
    const { container } = render(<Toast message="FYI" variant="info" onDismiss={jest.fn()} />);
    const toast = container.firstChild as HTMLElement;
    expect(toast).toHaveClass('toast-info');
  });

  it('calls onDismiss when dismiss button clicked', async () => {
    const user = userEvent.setup();
    const onDismiss = jest.fn();
    render(<Toast message="Dismiss me" onDismiss={onDismiss} />);

    const dismissBtn = screen.getByRole('button', { name: /dismiss/i });
    await user.click(dismissBtn);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('has fixed positioning classes', () => {
    const { container } = render(<Toast message="Fixed" onDismiss={jest.fn()} />);
    const toast = container.firstChild as HTMLElement;
    expect(toast).toHaveClass('fixed', 'bottom-4', 'right-4', 'z-50');
  });
});