import { Link } from 'react-router-dom'
import { Zap } from 'lucide-react'

interface AppBrandProps {
  to?: string
  className?: string
}

/** The dashboard brand lockup, shared with the welcome and auth pages. */
export default function AppBrand({ to = '/', className = '' }: AppBrandProps) {
  return (
    <Link to={to} className={`strip-brand${className ? ` ${className}` : ''}`} aria-label="Agile Comrade — home">
      <span className="strip-brand-logo">
        <Zap size={13} className="strip-brand-logo-icon" strokeWidth={2} />
      </span>
      <span className="strip-brand-text">
        <span className="strip-brand-name">Agile Comrade</span>
        <span className="strip-brand-tagline">Your sprint companion</span>
      </span>
    </Link>
  )
}
