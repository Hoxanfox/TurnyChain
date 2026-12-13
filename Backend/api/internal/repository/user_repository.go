// =================================================================
// ARCHIVO 2: /internal/repository/user_repository.go (ACTUALIZADO)
// =================================================================
package repository

import (
	"database/sql"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/google/uuid"
	"strings"
)

type UserRepository interface {
	CreateUser(user *domain.User) (*domain.User, error)
	GetUserByUsername(username string) (*domain.User, error)
	GetUserByID(id uuid.UUID) (*domain.User, error)
	GetUsers() ([]domain.User, error)
	UpdateUser(user *domain.User) (*domain.User, error)
	UpdateUserPassword(userID uuid.UUID, passwordHash string) error
	DeleteUser(userID uuid.UUID) error // La interfaz no cambia
}

type userRepository struct {
	db *sql.DB
}

func NewUserRepository(db *sql.DB) UserRepository {
	return &userRepository{db: db}
}

func (r *userRepository) CreateUser(user *domain.User) (*domain.User, error) {
	user.ID = uuid.New()
	if len(user.Roles) > 0 {
		user.Role = strings.Join(user.Roles, ",")
	}
	query := "INSERT INTO users (id, username, password_hash, role) VALUES ($1, $2, $3, $4)"
	_, err := r.db.Exec(query, user.ID, user.Username, user.PasswordHash, user.Role)
	if err != nil {
		return nil, err
	}
	user.Roles = splitRoles(user.Role)
	user.PasswordHash = ""
	return user, nil
}

// GetUserByUsername ahora solo busca usuarios activos.
func (r *userRepository) GetUserByUsername(username string) (*domain.User, error) {
	user := &domain.User{}
	query := "SELECT id, username, password_hash, role, is_active FROM users WHERE username = $1 AND is_active = true"
	err := r.db.QueryRow(query, username).Scan(&user.ID, &user.Username, &user.PasswordHash, &user.Role, &user.IsActive)
	user.Roles = splitRoles(user.Role)
	return user, err
}

func (r *userRepository) GetUserByID(id uuid.UUID) (*domain.User, error) {
	user := &domain.User{}
	query := "SELECT id, username, password_hash, role, is_active FROM users WHERE id = $1 AND is_active = true"
	err := r.db.QueryRow(query, id).Scan(&user.ID, &user.Username, &user.PasswordHash, &user.Role, &user.IsActive)
	user.Roles = splitRoles(user.Role)
	return user, err
}

// GetUsers ahora solo devuelve usuarios activos.
func (r *userRepository) GetUsers() ([]domain.User, error) {
	// El quinto campo detecta los placeholders creados por la restauración
	// blockchain (sin login) y el sexto quién tiene una sesión activa ahora,
	// para que la interfaz pueda mostrar solo a las personas conectadas.
	query := `
		SELECT u.id, u.username, u.role, u.is_active,
			(u.password_hash = $1),
			EXISTS (
				SELECT 1 FROM user_sessions s
				WHERE s.user_id = u.id
					AND s.revoked_at IS NULL
					AND s.expires_at > NOW()
			)
		FROM users u
		WHERE u.is_active = true
	`
	rows, err := r.db.Query(query, domain.PlaceholderUserPasswordHash)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	// CORRECCIÓN: Inicializamos la slice.
	users := make([]domain.User, 0)
	for rows.Next() {
		var user domain.User
		if err := rows.Scan(&user.ID, &user.Username, &user.Role, &user.IsActive, &user.IsPlaceholder, &user.HasActiveSession); err != nil {
			return nil, err
		}
		user.Roles = splitRoles(user.Role)
		users = append(users, user)
	}
	return users, nil
}

// UpdateUser actualiza un usuario en la base de datos. // <-- NUEVO
func (r *userRepository) UpdateUser(user *domain.User) (*domain.User, error) {
	query := "UPDATE users SET username = $1, role = $2 WHERE id = $3 RETURNING id, username, role"
	err := r.db.QueryRow(query, user.Username, user.Role, user.ID).Scan(&user.ID, &user.Username, &user.Role)
	if err != nil {
		return nil, err
	}
	user.Roles = splitRoles(user.Role)
	user.PasswordHash = ""
	return user, nil
}

func splitRoles(raw string) []string {
	parts := strings.Split(raw, ",")
	roles := make([]string, 0, len(parts))
	seen := make(map[string]struct{})
	for _, part := range parts {
		role := strings.ToLower(strings.TrimSpace(part))
		if role == "" {
			continue
		}
		if _, exists := seen[role]; exists {
			continue
		}
		seen[role] = struct{}{}
		roles = append(roles, role)
	}
	return roles
}

func (r *userRepository) UpdateUserPassword(userID uuid.UUID, passwordHash string) error {
	query := "UPDATE users SET password_hash = $1 WHERE id = $2"
	result, err := r.db.Exec(query, passwordHash, userID)
	if err != nil {
		return err
	}
	rowsAffected, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if rowsAffected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// DeleteUser ahora hace un "soft delete" actualizando la columna is_active.
func (r *userRepository) DeleteUser(userID uuid.UUID) error {
	query := "UPDATE users SET is_active = false WHERE id = $1"
	_, err := r.db.Exec(query, userID)
	return err
}
