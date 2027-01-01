package storage

import (
	"database/sql"
	"errors"
	"strings"
)

const evolutionSelfHealCols = `id, workspace_id, defect_id, branch_name, worktree_path, stage, red_evidence, green_evidence, diff_stat, error_msg, started_at, finished_at, cleaned_at`

type EvolutionSelfHealRunRow struct {
	ID            string `json:"id"`
	WorkspaceID   string `json:"workspaceId"`
	DefectID      string `json:"defectId"`
	BranchName    string `json:"branchName"`
	WorktreePath  string `json:"worktreePath"`
	Stage         string `json:"stage"`
	RedEvidence   string `json:"redEvidence"`
	GreenEvidence string `json:"greenEvidence"`
	DiffStat      string `json:"diffStat"`
	ErrorMsg      string `json:"errorMsg"`
	StartedAt     int64  `json:"startedAt"`
	FinishedAt    int64  `json:"finishedAt"`
	CleanedAt     int64  `json:"cleanedAt"`
}

func scanSelfHealRun(sc interface{ Scan(...any) error }) (EvolutionSelfHealRunRow, error) {
	var r EvolutionSelfHealRunRow
	return r, sc.Scan(&r.ID, &r.WorkspaceID, &r.DefectID, &r.BranchName, &r.WorktreePath, &r.Stage, &r.RedEvidence, &r.GreenEvidence, &r.DiffStat, &r.ErrorMsg, &r.StartedAt, &r.FinishedAt, &r.CleanedAt)
}

func (s *Store) CountSelfHealRunsSince(workspaceID string, sinceMs int64) (int, error) {
	var n int
	if s == nil || s.db == nil {
		return 0, nil
	}
	return n, s.db.QueryRow(`SELECT COUNT(*) FROM evolution_selfheal_runs WHERE workspace_id=? AND started_at>=?`, normalizeEvolutionWS(workspaceID), sinceMs).Scan(&n)
}

func (s *Store) CreateSelfHealRun(r EvolutionSelfHealRunRow) error {
	if s == nil || s.db == nil {
		return ErrEvolutionDraftNotFound
	}
	_, err := s.db.Exec(`INSERT INTO evolution_selfheal_runs (`+evolutionSelfHealCols+`) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, r.ID, normalizeEvolutionWS(r.WorkspaceID), r.DefectID, r.BranchName, r.WorktreePath, r.Stage, r.RedEvidence, r.GreenEvidence, r.DiffStat, r.ErrorMsg, r.StartedAt, r.FinishedAt, r.CleanedAt)
	return err
}

func (s *Store) UpdateSelfHealRunStage(workspaceID, runID, stage, redEv, greenEv, diffStat, errMsg string, finishedAt, cleanedAt int64) error {
	if s == nil || s.db == nil {
		return ErrEvolutionDraftNotFound
	}
	res, err := s.db.Exec(`UPDATE evolution_selfheal_runs SET stage=?, red_evidence=?, green_evidence=?, diff_stat=?, error_msg=?, finished_at=?, cleaned_at=? WHERE workspace_id=? AND id=?`, stage, redEv, greenEv, diffStat, errMsg, finishedAt, cleanedAt, normalizeEvolutionWS(workspaceID), strings.TrimSpace(runID))
	return checkEvolutionRowsAffected(res, err)
}

func (s *Store) GetLatestSelfHealRun(workspaceID string) (*EvolutionSelfHealRunRow, error) {
	if s == nil || s.db == nil {
		return nil, nil
	}
	r, err := scanSelfHealRun(s.db.QueryRow(`SELECT `+evolutionSelfHealCols+` FROM evolution_selfheal_runs WHERE workspace_id=? ORDER BY started_at DESC LIMIT 1`, normalizeEvolutionWS(workspaceID)))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &r, err
}

func (s *Store) GetSelfHealRunByID(workspaceID, runID string) (*EvolutionSelfHealRunRow, error) {
	if s == nil || s.db == nil {
		return nil, ErrEvolutionDraftNotFound
	}
	r, err := scanSelfHealRun(s.db.QueryRow(`SELECT `+evolutionSelfHealCols+` FROM evolution_selfheal_runs WHERE workspace_id=? AND id=?`, normalizeEvolutionWS(workspaceID), strings.TrimSpace(runID)))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrEvolutionDraftNotFound
	}
	return &r, err
}
