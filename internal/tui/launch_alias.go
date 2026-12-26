package tui

import "parrier/internal/launch"

// Everything needed to start and follow a run lives in internal/launch, shared
// with the web dashboard. These aliases keep the console's vocabulary.
type (
	Mode                = launch.Mode
	TargetResult        = launch.TargetResult
	Prices              = launch.Prices
	RunConfig           = launch.RunConfig
	ExitResult          = launch.ExitResult
	controlVerb         = launch.ControlVerb
	Supervisor          = launch.Supervisor
	providerPrices      = launch.Prices
	providerProfile     = launch.Profile
	providerStoreFile   = launch.StoreFile
	engineSettings      = launch.EngineSettings
	providerStore       = launch.Store
	storeError          = launch.StoreError
	providerTemplate    = launch.Template
	roleModelAssignment = launch.RoleAssignment
)

const (
	ModeWeb            = launch.ModeWeb
	ModeAndroidDynamic = launch.ModeAndroidDynamic
	ModeStatic         = launch.ModeStatic
	ModeUnknown        = launch.ModeUnknown
	childLogName       = launch.ChildLogName
	eventsFileName     = launch.EventsFileName
	scanModeDeep       = launch.ScanModeDeep
)

var (
	ErrSourceTarget      = launch.ErrSourceTarget
	ErrChildNotRunning   = launch.ErrChildNotRunning
	errNotReading        = launch.ErrNotReading
	ResolveTarget        = launch.ResolveTarget
	NewSupervisor        = launch.NewSupervisor
	TailEvents           = launch.TailEvents
	tailPass             = launch.TailPass
	sanitizeRunName      = launch.SanitizeRunName
	randomRunSuffix      = launch.RandomRunSuffix
	executableDir        = launch.ExecutableDir
	pathExists           = launch.PathExists
	extractPaths         = launch.ExtractPaths
	looksLikeHostPort    = launch.LooksLikeHostPort
	providerTemplates    = launch.Templates
	agentRoleContracts   = launch.RoleContracts
	copyRoleAssignments  = launch.CopyRoleAssignments
	profileByID          = launch.ProfileByID
	resolveRoleModels    = launch.ResolveRoleModels
	anthropicBaseFor     = launch.AnthropicBaseFor
	maskKey              = launch.MaskKey
	slug                 = launch.Slug
	normalizeScopeList   = launch.NormalizeScopeList
	pricesFromEnv        = launch.PricesFromEnv
	runsRootDefault      = launch.RunsRootDefault
	defaultProvidersPath = launch.DefaultProvidersPath
)
