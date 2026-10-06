package realtime

import "sync"

// BufferSize is the per-connection outbound queue of tech.md §9. A client that falls this far
// behind is cut off with 1011 and comes back through a reconnect and a fresh snapshot.
const BufferSize = 64

// Client is one connection as the hub sees it: who it is, which room it is in, and its queue.
type Client struct {
	StaffID     string
	VenueID     string
	DisplayName string

	send       chan []byte
	onOverflow func()

	mu       sync.Mutex
	hallID   string
	pending  bool
	buffered [][]byte
	closed   bool
}

// NewClient makes a client with an outbound queue of size buffer. onOverflow runs once when the
// queue is full; the connection layer closes the socket with 1011 there.
func NewClient(staffID, venueID, displayName string, buffer int, onOverflow func()) *Client {
	return &Client{
		StaffID:     staffID,
		VenueID:     venueID,
		DisplayName: displayName,
		send:        make(chan []byte, buffer),
		onOverflow:  onOverflow,
	}
}

// Outbound is the queue the connection writer drains. It is closed when the client is closed.
func (c *Client) Outbound() <-chan []byte { return c.send }

// HallID is the room the client is subscribed to, or "" before subscribe.
func (c *Client) HallID() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.hallID
}

// deliver queues a message. While a snapshot is being built the message waits in buffered, so it
// reaches the client after the snapshot and never before it.
func (c *Client) deliver(msg []byte) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closed {
		return
	}
	if c.pending {
		if len(c.buffered) >= cap(c.send) {
			c.overflowLocked()
			return
		}
		c.buffered = append(c.buffered, msg)
		return
	}
	c.enqueueLocked(msg)
}

func (c *Client) enqueueLocked(msg []byte) {
	select {
	case c.send <- msg:
	default:
		c.overflowLocked()
	}
}

func (c *Client) overflowLocked() {
	if c.closed {
		return
	}
	c.closed = true
	close(c.send)
	if c.onOverflow != nil {
		go c.onOverflow()
	}
}

// startSnapshot moves the client into a room in pending mode: broadcasts queue up behind the snapshot.
func (c *Client) startSnapshot(hallID string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.hallID = hallID
	c.pending = true
	c.buffered = nil
}

// finishSnapshot sends the snapshot, then everything published while it was being built.
func (c *Client) finishSnapshot(snapshot []byte) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.pending = false
	if c.closed {
		return
	}
	c.enqueueLocked(snapshot)
	for _, msg := range c.buffered {
		if c.closed {
			break
		}
		c.enqueueLocked(msg)
	}
	c.buffered = nil
}

// abortSnapshot leaves the room after a failed snapshot; the buffered broadcasts are dropped with it.
func (c *Client) abortSnapshot() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.hallID = ""
	c.pending = false
	c.buffered = nil
}

// Close stops delivery and closes the queue so the writer exits.
func (c *Client) Close() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closed {
		return
	}
	c.closed = true
	close(c.send)
}
