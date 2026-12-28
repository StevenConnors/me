import { fireEvent, render } from '@testing-library/react';
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { Actions } from '@/app/poker/Actions';
import { act, freshTable, join, view } from '@/lib/poker/table';

afterEach(() => { vi.unstubAllGlobals(); });

it('allows a cash rebuy after a departure clears the completed hand', () => {
  vi.stubGlobal('React', React);
  const table = freshTable('cash');
  for (const name of ['June', 'Rei', 'Kai']) join(table, name, name);
  table.seats[0].stack = 0;
  const command = {id: 'cash', version: 0};
  act(table, 2, {...command, kind: 'leave'}, 10000);
  const room = view(table, 0);
  expect(room.street).toBe('waiting');
  const controls = render(<Actions room={room} wait={0}
    send={action => act(table, 0, {...command, ...action}, 11000)} />);
  fireEvent.click(controls.getByRole('button', {name: /Rebuy/}));
  expect(table.seats[0].stack).toBe(200);
  controls.unmount();
});
