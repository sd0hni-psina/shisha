package venue

// SetCodes replaces the join code source, so a test can force a collision with an existing venue.
func (s *Service) SetCodes(codes func() (string, error)) { s.codes = codes }
