package orchestrator

func compactStageWindowAndSteps(threads []*ThreadRecord, stats *hostStateCompactStats) {
	for _, t := range threads {
		if t == nil || len(t.Messages) == 0 {
			continue
		}
		total := len(t.Messages)
		if total > defaultSyncMaxMessagesPerThread {
			drop := total - defaultSyncMaxMessagesPerThread
			t.Messages = append([]MessageRecord(nil), t.Messages[drop:]...)
			t.HistoryTruncated = true
			t.TotalMessages = total
			stats.TrimmedThreads++
			stats.DroppedMessages += drop
		}
		keepStepsFrom := len(t.Messages) - recentFullStepsMessages
		if keepStepsFrom < 0 {
			keepStepsFrom = 0
		}
		for i := range t.Messages {
			if t.Messages[i].Steps == "" {
				continue
			}
			if i < keepStepsFrom || len(t.Messages[i].Steps) > maxSingleStepBytes {
				t.Messages[i].Steps = ""
				stats.StrippedSteps++
			}
		}
	}
}

func compactStageStripAllSteps(threads []*ThreadRecord, stats *hostStateCompactStats) {
	for _, t := range threads {
		if t == nil {
			continue
		}
		for i := range t.Messages {
			if t.Messages[i].Steps != "" {
				t.Messages[i].Steps = ""
				stats.StrippedSteps++
			}
		}
	}
}

func compactStageTrimLongestThreads(threads []*ThreadRecord, budgetBytes int, size int, stats *hostStateCompactStats) int {
	for size > budgetBytes {
		longestIdx := -1
		longestLen := minSyncMessagesPerThread
		for i, t := range threads {
			if t != nil && len(t.Messages) > longestLen {
				longestLen = len(t.Messages)
				longestIdx = i
			}
		}
		if longestIdx < 0 {
			break
		}
		t := threads[longestIdx]
		if !t.HistoryTruncated {
			t.TotalMessages = len(t.Messages)
			stats.TrimmedThreads++
		}
		nextLen := len(t.Messages) / 2
		if nextLen < minSyncMessagesPerThread {
			nextLen = minSyncMessagesPerThread
		}
		drop := len(t.Messages) - nextLen
		t.Messages = append([]MessageRecord(nil), t.Messages[drop:]...)
		t.HistoryTruncated = true
		stats.DroppedMessages += drop
		size = marshalSize(threads)
	}
	return size
}

func compactStageTruncateOversizedText(threads []*ThreadRecord, budgetBytes int, stats *hostStateCompactStats) int {
	size := marshalSize(threads)
	for _, textCap := range []int{maxSyncMessageTextBytes, 16 << 10, minSyncMessageTextBytes} {
		for _, t := range threads {
			if t == nil {
				continue
			}
			for i := range t.Messages {
				if len(t.Messages[i].Text) > textCap {
					t.Messages[i].Text = truncateUTF8Bytes(t.Messages[i].Text, textCap) + syncTruncatedSuffix
					stats.TruncatedTexts++
				}
			}
		}
		size = marshalSize(threads)
		if size <= budgetBytes {
			break
		}
	}
	return size
}

// compactHostStateThreads bounds the serialized size of thread snapshots emitted
// in host.state so large local SQLite histories never exceed the relay WebSocket
// frame limit. It operates exclusively on cloned ThreadRecord/MessageRecord
// structs and never mutates in-memory orchestrator state or SQLite storage.
func compactHostStateThreads(threads []*ThreadRecord, budgetBytes int) hostStateCompactStats {
	var stats hostStateCompactStats
	if budgetBytes <= 0 {
		budgetBytes = hostStateSoftBudgetBytes
	}
	compactStageWindowAndSteps(threads, &stats)
	size := marshalSize(threads)
	if size <= budgetBytes {
		stats.FinalBytes = size
		return stats
	}
	compactStageStripAllSteps(threads, &stats)
	size = marshalSize(threads)
	if size <= budgetBytes {
		stats.FinalBytes = size
		return stats
	}
	size = compactStageTrimLongestThreads(threads, budgetBytes, size, &stats)
	if size <= budgetBytes {
		stats.FinalBytes = size
		return stats
	}
	stats.FinalBytes = compactStageTruncateOversizedText(threads, budgetBytes, &stats)
	return stats
}
