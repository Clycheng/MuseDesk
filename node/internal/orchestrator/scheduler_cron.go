package orchestrator

import (
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/storage"
)

// CronSpec represents a validated standard 5-field cron expression:
// minute (0-59), hour (0-23), day-of-month (1-31), month (1-12), day-of-week (0-6, 0=Sun).
type CronSpec struct {
	Minutes [60]bool
	Hours   [24]bool
	DOM     [32]bool
	Months  [13]bool
	DOW     [7]bool
	DOMWild bool
	DOWWild bool
}

func splitCronStep(part string) (string, int, error) {
	idx := strings.Index(part, "/")
	if idx < 0 {
		return part, 1, nil
	}
	st, err := strconv.Atoi(part[idx+1:])
	if err != nil || st <= 0 {
		return "", 0, fmt.Errorf("invalid step %q", part[idx+1:])
	}
	return part[:idx], st, nil
}

func addCronStepRange(lo, hi, step int, addVal func(int) error) error {
	for v := lo; v <= hi; v += step {
		if err := addVal(v); err != nil {
			return err
		}
	}
	return nil
}

func expandCronRange(rangePart string, step int, allowSevenAsZero bool, addVal func(int) error) error {
	idx := strings.Index(rangePart, "-")
	lo, err1 := strconv.Atoi(rangePart[:idx])
	hi, err2 := strconv.Atoi(rangePart[idx+1:])
	if err1 != nil || err2 != nil {
		return fmt.Errorf("invalid range %q", rangePart)
	}
	if allowSevenAsZero && hi == 7 && lo <= 6 {
		if err := addCronStepRange(lo, 6, step, addVal); err != nil {
			return err
		}
		if (7-lo)%step == 0 {
			_ = addVal(0)
		}
		return nil
	}
	if lo > hi {
		return fmt.Errorf("range start %d > end %d", lo, hi)
	}
	return addCronStepRange(lo, hi, step, addVal)
}

func parseCronPart(part string, minVal, maxVal int, allowSevenAsZero bool, addVal func(int) error) error {
	rangePart, step, err := splitCronStep(part)
	if err != nil {
		return err
	}
	if rangePart == "*" {
		return addCronStepRange(minVal, maxVal, step, addVal)
	}
	if strings.Contains(rangePart, "-") {
		return expandCronRange(rangePart, step, allowSevenAsZero, addVal)
	}
	v, err := strconv.Atoi(rangePart)
	if err != nil {
		return fmt.Errorf("invalid number %q", rangePart)
	}
	return addVal(v)
}

func parseCronField(field string, minVal, maxVal int, allowSevenAsZero bool) ([]int, bool, error) {
	field = strings.TrimSpace(field)
	if field == "" {
		return nil, false, fmt.Errorf("empty cron field")
	}
	seen := map[int]bool{}
	var out []int
	addVal := func(v int) error {
		if allowSevenAsZero && v == 7 {
			v = 0
		}
		if v < minVal || v > maxVal {
			return fmt.Errorf("value %d out of range [%d..%d]", v, minVal, maxVal)
		}
		if !seen[v] {
			seen[v] = true
			out = append(out, v)
		}
		return nil
	}
	for _, part := range strings.Split(field, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			return nil, false, fmt.Errorf("empty list entry in %q", field)
		}
		if err := parseCronPart(part, minVal, maxVal, allowSevenAsZero, addVal); err != nil {
			return nil, false, err
		}
	}
	if len(out) == 0 {
		return nil, false, fmt.Errorf("no values matched in %q", field)
	}
	return out, field == "*", nil
}

// ParseCron parses a standard 5-field cron expression.
func ParseCron(expr string) (*CronSpec, error) {
	fields := strings.Fields(strings.TrimSpace(expr))
	if len(fields) != 5 {
		return nil, fmt.Errorf("cron expression must have 5 fields (min hour day month weekday), got %d", len(fields))
	}
	spec := &CronSpec{}
	defs := []struct {
		name             string
		min, max         int
		allowSevenAsZero bool
		dst              []bool
		wild             *bool
	}{
		{"minute", 0, 59, false, spec.Minutes[:], nil},
		{"hour", 0, 23, false, spec.Hours[:], nil},
		{"day-of-month", 1, 31, false, spec.DOM[:], &spec.DOMWild},
		{"month", 1, 12, false, spec.Months[:], nil},
		{"weekday", 0, 6, true, spec.DOW[:], &spec.DOWWild},
	}
	for i, d := range defs {
		vals, wild, err := parseCronField(fields[i], d.min, d.max, d.allowSevenAsZero)
		if err != nil {
			return nil, fmt.Errorf("%s field: %w", d.name, err)
		}
		if d.wild != nil {
			*d.wild = wild
		}
		for _, v := range vals {
			d.dst[v] = true
		}
	}
	return spec, nil
}

func (c *CronSpec) matchesDay(t time.Time) bool {
	domMatch, dowMatch := c.DOM[t.Day()], c.DOW[int(t.Weekday())]
	if c.DOMWild && c.DOWWild {
		return true
	}
	if c.DOMWild {
		return dowMatch
	}
	if c.DOWWild {
		return domMatch
	}
	return domMatch || dowMatch
}

// Next returns the earliest timestamp strictly after `from` that matches the cron schedule.
func (c *CronSpec) Next(from time.Time) (time.Time, error) {
	t := from.Truncate(time.Minute).Add(time.Minute)
	limit := from.AddDate(4, 0, 0)
	for t.Before(limit) {
		if !c.Months[int(t.Month())] {
			t = time.Date(t.Year(), t.Month()+1, 1, 0, 0, 0, 0, t.Location())
			continue
		}
		if !c.matchesDay(t) {
			t = time.Date(t.Year(), t.Month(), t.Day()+1, 0, 0, 0, 0, t.Location())
			continue
		}
		if !c.Hours[t.Hour()] {
			t = time.Date(t.Year(), t.Month(), t.Day(), t.Hour()+1, 0, 0, 0, t.Location())
			continue
		}
		if !c.Minutes[t.Minute()] {
			t = t.Add(time.Minute)
			continue
		}
		return t, nil
	}
	return time.Time{}, fmt.Errorf("no matching schedule time within 4 years")
}

// ValidateMinCronInterval verifies 12 consecutive cron trigger gaps are all >= minGap.
func ValidateMinCronInterval(expr string, minGap time.Duration) error {
	spec, err := ParseCron(expr)
	if err != nil || minGap <= 0 {
		return err
	}
	prev, err := spec.Next(time.Now().UTC())
	for i := 1; err == nil && i < 12; i++ {
		next, nerr := spec.Next(prev)
		if nerr != nil {
			return nerr
		}
		if gap := next.Sub(prev); gap < minGap {
			return fmt.Errorf("cron trigger interval %s is below minimum allowed %s", gap, minGap)
		}
		prev = next
	}
	return err
}

func computeNextRunMs(job storage.ScheduleRow, now time.Time) (int64, error) {
	if !job.Enabled {
		return 0, nil
	}
	if job.Kind == "once" {
		if job.RunAtMs <= 0 {
			return 0, fmt.Errorf("one-shot schedule requires a target run time")
		}
		return job.RunAtMs, nil
	}
	spec, err := ParseCron(job.CronExpr)
	if err != nil {
		return 0, err
	}
	next, err := spec.Next(now)
	if err != nil {
		return 0, err
	}
	return next.UnixMilli(), nil
}
