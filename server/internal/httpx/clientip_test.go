package httpx_test

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/httpx"
)

// clientAddrOf runs one request from remote with the given X-Forwarded-For lines through WithProxyTrust.
func clientAddrOf(t *testing.T, trust *httpx.ProxyTrust, remote string, forwarded ...string) netip.Addr {
	t.Helper()
	var got netip.Addr
	h := httpx.WithProxyTrust(trust)(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		got = httpx.ClientAddr(r)
	}))
	req := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/v1/join", nil)
	req.RemoteAddr = remote
	for _, f := range forwarded {
		req.Header.Add("X-Forwarded-For", f)
	}
	h.ServeHTTP(httptest.NewRecorder(), req)
	return got
}

func noLookup(context.Context, string, string) ([]netip.Addr, error) {
	return nil, errors.New("no lookup expected")
}

// tech.md §8 v10: X-Forwarded-For counts only from the trusted proxy, and then only its rightmost value.
func TestClientAddr(t *testing.T) {
	caddy := httpx.NewProxyTrust("172.18.0.5", noLookup, time.Now)
	cases := []struct {
		name      string
		trust     *httpx.ProxyTrust
		remote    string
		forwarded []string
		want      string
	}{
		{"a direct request is its connection", nil, "203.0.113.7:51000", nil, "203.0.113.7"},
		{"a forged header on a direct request is ignored", nil, "203.0.113.7:51000", []string{"198.51.100.1"}, "203.0.113.7"},
		{"an empty TRUSTED_PROXY trusts nobody", httpx.NewProxyTrust("", noLookup, time.Now), "172.18.0.5:40000", []string{"198.51.100.1"}, "172.18.0.5"},
		{"a header from another address than the proxy is ignored", caddy, "172.18.0.1:40000", []string{"198.51.100.1"}, "172.18.0.1"},
		{"the proxy names the client", caddy, "172.18.0.5:40000", []string{"198.51.100.1"}, "198.51.100.1"},
		{"the rightmost value is the one the proxy appended", caddy, "172.18.0.5:40000", []string{"10.0.0.1, 198.51.100.1"}, "198.51.100.1"},
		{"of repeated lines the last one counts", caddy, "172.18.0.5:40000", []string{"10.0.0.1", "198.51.100.2"}, "198.51.100.2"},
		{"a value that is not an IP leaves the connection", caddy, "172.18.0.5:40000", []string{"198.51.100.1, unknown"}, "172.18.0.5"},
		{"no header from the proxy leaves the connection", caddy, "172.18.0.5:40000", nil, "172.18.0.5"},
		{"an IPv6 client behind the proxy", caddy, "172.18.0.5:40000", []string{"2001:db8::7"}, "2001:db8::7"},
		{"an IPv4 address written as IPv6 is IPv4", nil, "[::ffff:203.0.113.7]:51000", nil, "203.0.113.7"},
		{"a proxy given as IPv6", httpx.NewProxyTrust("fd00::5", noLookup, time.Now), "[fd00::5]:40000", []string{"198.51.100.1"}, "198.51.100.1"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, netip.MustParseAddr(tc.want), clientAddrOf(t, tc.trust, tc.remote, tc.forwarded...))
		})
	}
}

type fakeDNS struct {
	answer []netip.Addr
	err    error
	calls  int
}

func (f *fakeDNS) lookup(_ context.Context, network, host string) ([]netip.Addr, error) {
	f.calls++
	if network != "ip" || host != "caddy" {
		return nil, errors.New("unexpected lookup")
	}
	return f.answer, f.err
}

type stepClock struct{ now time.Time }

func (c *stepClock) Now() time.Time { return c.now }

var (
	caddyOld = netip.MustParseAddr("172.18.0.5")
	caddyNew = netip.MustParseAddr("172.18.0.9")
	stranger = netip.MustParseAddr("172.18.0.1")
)

// tech.md §8 v10: the name is cached for a minute and re-resolved at most once a second for an
// unknown address, so a recreated Caddy is trusted again without a restart of api.
func TestProxyTrustByName(t *testing.T) {
	dns := &fakeDNS{answer: []netip.Addr{caddyOld}}
	clock := &stepClock{now: time.Date(2026, 10, 8, 12, 0, 0, 0, time.UTC)}
	trust := httpx.NewProxyTrust("caddy", dns.lookup, clock.Now)
	ctx := t.Context()

	require.True(t, trust.Trusts(ctx, caddyOld))
	require.True(t, trust.Trusts(ctx, caddyOld))
	require.Equal(t, 1, dns.calls, "the answer is cached")

	require.False(t, trust.Trusts(ctx, stranger))
	require.False(t, trust.Trusts(ctx, stranger))
	require.Equal(t, 1, dns.calls, "an unknown address within a second of the last lookup does not resolve again")

	clock.now = clock.now.Add(time.Second)
	require.False(t, trust.Trusts(ctx, stranger))
	require.Equal(t, 2, dns.calls, "an unknown address a second later resolves again")

	dns.answer = []netip.Addr{caddyNew}
	clock.now = clock.now.Add(time.Second)
	require.True(t, trust.Trusts(ctx, caddyNew), "a recreated Caddy is trusted at its new address")
	require.False(t, trust.Trusts(ctx, caddyOld), "and no longer at the old one")
	require.Equal(t, 3, dns.calls)

	clock.now = clock.now.Add(time.Minute)
	require.True(t, trust.Trusts(ctx, caddyNew))
	require.Equal(t, 4, dns.calls, "the cache expires after a minute")
}

func TestProxyTrustKeepsTheAddressesWhenALookupFails(t *testing.T) {
	dns := &fakeDNS{answer: []netip.Addr{caddyOld}}
	clock := &stepClock{now: time.Date(2026, 10, 8, 12, 0, 0, 0, time.UTC)}
	trust := httpx.NewProxyTrust("caddy", dns.lookup, clock.Now)
	require.True(t, trust.Trusts(t.Context(), caddyOld))

	dns.err = errors.New("dns down")
	clock.now = clock.now.Add(2 * time.Minute)
	require.True(t, trust.Trusts(t.Context(), caddyOld), "a stale answer beats merging every client into the proxy")
	require.False(t, trust.Trusts(t.Context(), stranger))
}

func TestProxyTrustOfAnUnresolvableNameTrustsNobody(t *testing.T) {
	dns := &fakeDNS{err: errors.New("no such host")}
	trust := httpx.NewProxyTrust("caddy", dns.lookup, time.Now)
	require.False(t, trust.Trusts(t.Context(), caddyOld))
}

func TestANilProxyTrustTrustsNobody(t *testing.T) {
	var trust *httpx.ProxyTrust
	require.False(t, trust.Trusts(t.Context(), caddyOld))
}
