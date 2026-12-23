package repo

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/glebarez/sqlite"
	"github.com/musedesk/musedesk/cloud/internal/model"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"gorm.io/gorm/logger"
)

var (
	ErrNotFound         = errors.New("not found")
	ErrAlreadyExists    = errors.New("already exists")
	ErrInvalidPairCode  = errors.New("pairing code is invalid, used, or expired")
	ErrHostLimitReached = errors.New("plan host limit reached")
)

type Repository struct {
	db     *gorm.DB
	driver string
}

// Open initializes a GORM database. If databaseURL is set (postgres://...),
// PostgreSQL is used; otherwise a pure-Go SQLite database is created in dataDir.
func Open(dataDir, databaseURL string) (*Repository, error) {
	var (
		dialector gorm.Dialector
		driver    string
	)
	if strings.TrimSpace(databaseURL) != "" {
		dialector = postgres.Open(databaseURL)
		driver = "postgres"
	} else {
		if err := os.MkdirAll(dataDir, 0o700); err != nil {
			return nil, err
		}
		dbPath := filepath.Join(dataDir, "musedesk.db")
		dsn := fmt.Sprintf("file:%s?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)", dbPath)
		dialector = sqlite.Open(dsn)
		driver = "sqlite"
	}

	db, err := gorm.Open(dialector, &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		return nil, fmt.Errorf("open %s db: %w", driver, err)
	}

	sqlDB, err := db.DB()
	if err == nil {
		if driver == "sqlite" {
			sqlDB.SetMaxOpenConns(1)
		} else {
			sqlDB.SetMaxOpenConns(25)
			sqlDB.SetMaxIdleConns(5)
		}
	}

	if err := db.AutoMigrate(&model.User{}, &model.Host{}, &model.PairCode{}, &model.Skill{}); err != nil {
		return nil, fmt.Errorf("auto-migrate: %w", err)
	}

	r := &Repository{db: db, driver: driver}
	if dataDir != "" {
		if err := r.migrateLegacyStateJSON(filepath.Join(dataDir, "state.json")); err != nil {
			slog.Warn("legacy state.json migration warning", "err", err)
		}
	}
	return r, nil
}

func (r *Repository) Driver() string { return r.driver }

func (r *Repository) Close() error {
	sqlDB, err := r.db.DB()
	if err != nil {
		return err
	}
	return sqlDB.Close()
}

// migrateLegacyStateJSON transparently imports accounts/hosts/skills from v0.1 JSON store on upgrade.
func (r *Repository) migrateLegacyStateJSON(path string) error {
	raw, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	if len(raw) == 0 {
		return nil
	}
	var legacy struct {
		Users map[string]struct {
			ID           string     `json:"id"`
			Email        string     `json:"email"`
			DisplayName  string     `json:"displayName"`
			PasswordHash string     `json:"passwordHash"`
			Plan         model.Plan `json:"plan"`
			CreatedAt    int64      `json:"createdAt"`
		} `json:"users"`
		Hosts map[string]struct {
			ID              string             `json:"id"`
			UserID          string             `json:"userId"`
			Name            string             `json:"name"`
			Kind            string             `json:"kind"`
			OS              string             `json:"os"`
			Arch            string             `json:"arch"`
			PublicKey       string             `json:"publicKey"`
			DeviceTokenHash string             `json:"deviceTokenHash"`
			Engines         []model.EngineInfo `json:"engines"`
			CreatedAt       int64              `json:"createdAt"`
			LastSeenAt      int64              `json:"lastSeenAt"`
		} `json:"hosts"`
		Skills map[string]map[string]struct {
			Name        string `json:"name"`
			Source      string `json:"source"`
			Description string `json:"description"`
			Enabled     bool   `json:"enabled"`
			AddedAt     int64  `json:"addedAt"`
		} `json:"skills"`
	}
	if err := json.Unmarshal(raw, &legacy); err != nil {
		return err
	}

	importedUsers := 0
	err = r.db.Transaction(func(tx *gorm.DB) error {
		for _, u := range legacy.Users {
			tier := u.Plan.Tier
			if tier == "" {
				tier = "personal"
			}
			maxH := u.Plan.MaxHosts
			if maxH <= 0 {
				maxH = 5
			}
			rec := model.User{
				ID:           u.ID,
				Email:        strings.ToLower(strings.TrimSpace(u.Email)),
				DisplayName:  u.DisplayName,
				PasswordHash: u.PasswordHash,
				PlanTier:     tier,
				MaxHosts:     maxH,
				CreatedAt:    u.CreatedAt,
			}
			res := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&rec)
			if res.Error != nil {
				return res.Error
			}
			importedUsers += int(res.RowsAffected)
		}
		for _, h := range legacy.Hosts {
			rec := model.Host{
				ID:              h.ID,
				UserID:          h.UserID,
				Name:            h.Name,
				Kind:            h.Kind,
				OS:              h.OS,
				Arch:            h.Arch,
				PublicKey:       h.PublicKey,
				DeviceTokenHash: h.DeviceTokenHash,
				Engines:         model.EngineList(h.Engines),
				CreatedAt:       h.CreatedAt,
				LastSeenAt:      h.LastSeenAt,
			}
			if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&rec).Error; err != nil {
				return err
			}
		}
		for uid, sm := range legacy.Skills {
			for _, sk := range sm {
				rec := model.Skill{
					UserID:      uid,
					Name:        sk.Name,
					Source:      sk.Source,
					Description: sk.Description,
					Enabled:     sk.Enabled,
					AddedAt:     sk.AddedAt,
				}
				if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&rec).Error; err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	if importedUsers > 0 {
		slog.Info("migrated legacy state.json into GORM database", "users", importedUsers, "driver", r.driver)
	}
	_ = os.Rename(path, path+".migrated.bak")
	return nil
}

func (r *Repository) UserCount() int64 {
	var n int64
	r.db.Model(&model.User{}).Count(&n)
	return n
}

func (r *Repository) CreateUser(u *model.User) error {
	u.Email = strings.ToLower(strings.TrimSpace(u.Email))
	if u.PlanTier == "" {
		u.PlanTier = "personal"
	}
	if u.MaxHosts <= 0 {
		u.MaxHosts = 5
	}
	var existing int64
	r.db.Model(&model.User{}).Where("email = ?", u.Email).Count(&existing)
	if existing > 0 {
		return ErrAlreadyExists
	}
	if err := r.db.Create(u).Error; err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			return ErrAlreadyExists
		}
		return err
	}
	return nil
}

func (r *Repository) GetUserByEmail(email string) (*model.User, error) {
	var u model.User
	err := r.db.Where("email = ?", strings.ToLower(strings.TrimSpace(email))).First(&u).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrNotFound
	}
	return &u, err
}

func (r *Repository) GetUserByID(id string) (*model.User, error) {
	var u model.User
	err := r.db.Where("id = ?", id).First(&u).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrNotFound
	}
	return &u, err
}

func (r *Repository) CreatePairCode(code, userID string, ttl time.Duration) (*model.PairCode, error) {
	now := time.Now().Unix()
	_ = r.db.Where("used = ? OR expires_at < ?", true, now).Delete(&model.PairCode{}).Error
	pc := &model.PairCode{
		Code:      strings.ToUpper(code),
		UserID:    userID,
		ExpiresAt: time.Now().Add(ttl).Unix(),
		Used:      false,
	}
	if err := r.db.Create(pc).Error; err != nil {
		return nil, err
	}
	return pc, nil
}

func (r *Repository) ClaimPairCode(code string, h *model.Host) (*model.Host, error) {
	norm := strings.ToUpper(strings.TrimSpace(code))
	var out model.Host
	err := r.db.Transaction(func(tx *gorm.DB) error {
		var pc model.PairCode
		if err := tx.Where("code = ?", norm).First(&pc).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrInvalidPairCode
			}
			return err
		}
		if pc.Used || time.Now().Unix() > pc.ExpiresAt {
			return ErrInvalidPairCode
		}
		var u model.User
		if err := tx.Where("id = ?", pc.UserID).First(&u).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrNotFound
			}
			return err
		}
		var hostCount int64
		tx.Model(&model.Host{}).Where("user_id = ?", u.ID).Count(&hostCount)
		if u.MaxHosts > 0 && int(hostCount) >= u.MaxHosts {
			return ErrHostLimitReached
		}
		res := tx.Model(&model.PairCode{}).Where("code = ? AND used = ?", norm, false).Update("used", true)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return ErrInvalidPairCode
		}
		now := time.Now().UnixMilli()
		out = *h
		out.UserID = u.ID
		out.CreatedAt = now
		out.LastSeenAt = now
		if out.Engines == nil {
			out.Engines = model.EngineList{}
		}
		return tx.Create(&out).Error
	})
	if err != nil {
		return nil, err
	}
	return &out, nil
}

func (r *Repository) ListHostsByUser(userID string) ([]*model.Host, error) {
	var hosts []*model.Host
	err := r.db.Where("user_id = ?", userID).Order("created_at asc").Find(&hosts).Error
	return hosts, err
}

func (r *Repository) GetHost(hostID string) (*model.Host, error) {
	var h model.Host
	err := r.db.Where("id = ?", hostID).First(&h).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrNotFound
	}
	return &h, err
}

func (r *Repository) VerifyHostToken(hostID, tokenHash string) (*model.Host, error) {
	h, err := r.GetHost(hostID)
	if err != nil {
		return nil, err
	}
	if subtle.ConstantTimeCompare([]byte(h.DeviceTokenHash), []byte(tokenHash)) != 1 {
		return nil, ErrNotFound
	}
	return h, nil
}

func (r *Repository) UpdateHostCapabilities(hostID string, engines []model.EngineInfo) error {
	res := r.db.Model(&model.Host{}).Where("id = ?", hostID).Updates(map[string]any{
		"engines":      model.EngineList(engines),
		"last_seen_at": time.Now().UnixMilli(),
	})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *Repository) TouchHost(hostID string) {
	_ = r.db.Model(&model.Host{}).Where("id = ?", hostID).Update("last_seen_at", time.Now().UnixMilli()).Error
}

func (r *Repository) DeleteHost(userID, hostID string) error {
	res := r.db.Where("id = ? AND user_id = ?", hostID, userID).Delete(&model.Host{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *Repository) ListSkills(userID string) ([]*model.Skill, error) {
	var skills []*model.Skill
	err := r.db.Where("user_id = ?", userID).Order("added_at desc").Find(&skills).Error
	return skills, err
}

func (r *Repository) UpsertSkill(userID string, sk *model.Skill) error {
	sk.UserID = userID
	if sk.AddedAt == 0 {
		sk.AddedAt = time.Now().UnixMilli()
	}
	return r.db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "user_id"}, {Name: "name"}},
		DoUpdates: clause.AssignmentColumns([]string{"source", "description", "enabled", "added_at"}),
	}).Create(sk).Error
}

func (r *Repository) SetSkillEnabled(userID, name string, enabled bool) (*model.Skill, error) {
	var sk model.Skill
	err := r.db.Where("user_id = ? AND name = ?", userID, name).First(&sk).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	sk.Enabled = enabled
	if err := r.db.Save(&sk).Error; err != nil {
		return nil, err
	}
	return &sk, nil
}

func (r *Repository) DeleteSkill(userID, name string) error {
	res := r.db.Where("user_id = ? AND name = ?", userID, name).Delete(&model.Skill{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return ErrNotFound
	}
	return nil
}
