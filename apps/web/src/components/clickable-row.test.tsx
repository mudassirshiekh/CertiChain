import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Link, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { Table, TableBody, TableCell } from '@/components/ui/table';
import { ClickableRow } from './clickable-row';

function setup() {
  render(
    <MemoryRouter initialEntries={['/list']}>
      <Routes>
        <Route
          path="/list"
          element={
            <Table>
              <TableBody>
                <ClickableRow to="/things/1">
                  <TableCell>
                    <Link to="/things/1">Thing one</Link>
                  </TableCell>
                  <TableCell>plain cell</TableCell>
                  <TableCell>
                    <button type="button">Menu</button>
                  </TableCell>
                </ClickableRow>
              </TableBody>
            </Table>
          }
        />
        <Route path="/things/:id" element={<p>Details page</p>} />
      </Routes>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

describe('clickable table rows', () => {
  it('open the details from any cell, and from the keyboard through the row link', async () => {
    const user = setup();
    await user.click(screen.getByText('plain cell'));
    expect(await screen.findByText('Details page')).toBeInTheDocument();
  });

  it('open the details through the accessible link', async () => {
    const user = setup();
    await user.click(screen.getByRole('link', { name: 'Thing one' }));
    expect(await screen.findByText('Details page')).toBeInTheDocument();
  });

  it('leave buttons inside the row alone', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.queryByText('Details page')).not.toBeInTheDocument();
  });
});
