package model

import (
	"database/sql/driver"
	"encoding/json"
	"fmt"
)

type Plan struct {
	Tier     string `json:"tier"`
	MaxHosts int    `json:"maxHosts"`
}

type User struct {
	ID           string `gorm:"primaryKey;size:64" json:"id"`
	Email        string `gorm:"uniqueIndex;size:255;not null" json:"email"`
	DisplayName  string `gorm:"size:128;not null" json:"displayName"`
	PasswordHash string `gorm:"size:255;not null" json:"-"`
	PlanTier     string `gorm:"size:32;not null;default:personal" json:"-"`
	MaxHosts     int    `gorm:"not null;default:5" json:"-"`
	CreatedAt    int64  `gorm:"not null" json:"createdAt"`
}

func (u *User) Plan() Plan {
	tier := u.PlanTier
	if tier == "" {
		tier = "personal"
	}
	max := u.MaxHosts
	if max <= 0 {
		max = 5
	}
	return Plan{Tier: tier, MaxHosts: max}
}

type EngineInfo struct {
	Engine       string `json:"engine"`
	Installed    bool   `json:"installed"`
	Version      string `json:"version,omitempty"`
	LoggedIn     bool   `json:"loggedIn"`
	AccountLabel string `json:"accountLabel,omitempty"`
}

type EngineList []EngineInfo

func (e EngineList) Value() (driver.Value, error) {
	if e == nil {
		return "[]", nil
	}
	b, err := json.Marshal(e)
	return string(b), err
}

func (e *EngineList) Scan(src any) error {
	if src == nil {
		*e = EngineList{}
		return nil
	}
	var raw []byte
	switch v := src.(type) {
	case []byte:
		raw = v
	case string:
		raw = []byte(v)
	default:
		return fmt.Errorf("unsupported EngineList scan type %T", src)
	}
	if len(raw) == 0 {
		*e = EngineList{}
		return nil
	}
	return json.Unmarshal(raw, e)
}

type Host struct {
	ID              string     `gorm:"primaryKey;size:64" json:"id"`
	UserID          string     `gorm:"index;size:64;not null" json:"userId"`
	Name            string     `gorm:"size:128;not null" json:"name"`
	Kind            string     `gorm:"size:32;not null;default:mac" json:"kind"`
	OS              string     `gorm:"size:64" json:"os"`
	Arch            string     `gorm:"size:32" json:"arch"`
	PublicKey       string     `gorm:"size:255" json:"publicKey"`
	DeviceTokenHash string     `gorm:"size:128;not null" json:"-"`
	Engines         EngineList `gorm:"type:text;not null" json:"engines"`
	CreatedAt       int64      `gorm:"not null" json:"createdAt"`
	LastSeenAt      int64      `gorm:"not null" json:"lastSeenAt"`
}

type PairCode struct {
	Code      string `gorm:"primaryKey;size:32" json:"code"`
	UserID    string `gorm:"index;size:64;not null" json:"userId"`
	ExpiresAt int64  `gorm:"index;not null" json:"expiresAt"`
	Used      bool   `gorm:"not null;default:false" json:"used"`
}

type Skill struct {
	ID          uint   `gorm:"primaryKey;autoIncrement" json:"-"`
	UserID      string `gorm:"uniqueIndex:idx_user_skill;size:64;not null" json:"-"`
	Name        string `gorm:"uniqueIndex:idx_user_skill;size:128;not null" json:"name"`
	Source      string `gorm:"size:512;not null" json:"source"`
	Description string `gorm:"size:512" json:"description"`
	Enabled     bool   `gorm:"not null;default:true" json:"enabled"`
	AddedAt     int64  `gorm:"not null" json:"addedAt"`
}
