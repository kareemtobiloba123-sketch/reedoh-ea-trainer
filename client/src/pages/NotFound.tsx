import { Link } from 'react-router-dom';
import { PageHeader } from '../components/ui';

export default function NotFound() {
  return (
    <>
      <PageHeader title="Page not found" subtitle="That page does not exist in this dashboard." />
      <div className="empty-state">
        <strong>404</strong>
        <p>Check the address, or go back to the home page.</p>
        <div className="btn-row" style={{ justifyContent: 'center' }}>
          <Link className="btn primary" to="/">
            Back to Home
          </Link>
        </div>
      </div>
    </>
  );
}
