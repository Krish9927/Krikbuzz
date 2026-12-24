import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

/** Renders a component that needs a router (for <Link>), without the auth provider. */
export const renderRouted = (ui) => render(<MemoryRouter>{ui}</MemoryRouter>);
