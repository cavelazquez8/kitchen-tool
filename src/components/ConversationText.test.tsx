import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ConversationText } from './ConversationText';

afterEach(cleanup);

it('keeps step numbers across notes, and lists that directly follow a heading', () => {
  const { container } = render(
    <ConversationText
      text={
        '### Method\n1. Rinse **rice**.\n\n2. Boil.\n\nWait.\n\n3. Serve.\n---\nNotes\n- Salt last\n- Rest'
      }
    />,
  );
  expect(screen.getByRole('heading', { name: 'Method' })).toBeVisible();
  const lists = [...container.querySelectorAll('ol')];
  expect(lists.map((list) => [list.start, list.children.length])).toEqual([
    [1, 2],
    [3, 1],
  ]);
  expect(container.querySelector('strong')).toHaveTextContent('rice');
  expect(container.querySelector('ul')?.children).toHaveLength(2);
  expect(container).not.toHaveTextContent('- Salt');
  expect(container).not.toHaveTextContent('---');
});
