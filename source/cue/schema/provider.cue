package catalog

#Provider: close({
	name: string & !=""
	// The provider's public page for the platform that serves models: one that a visitor reads
	// without an account, and the platform's own address where it sells several products.
	websiteUrl: #WebsiteUrl
	aliases?:   [...#Slug]
	// The company that sells access through this provider, which gives its headquarters. It runs
	// the provider's models unless a route or a deployment names another hosting.
	companyId: #Id
	// The places where an account's resources can keep data, for providers whose accounts choose
	// one. A credential narrows the storage of the deployments that it serves to its resource's
	// place, so each place must be listed even when no deployment names it.
	accountLocations?: [#LocationId, ...#LocationId]
	// What an account with the provider can hold that changes how the provider handles its
	// requests. A credential states which ones its account holds.
	accountOptions?: [#AccountOption, ...#AccountOption]
	dataHandling:    #ProviderDataHandling
	// The date that the provider names for ending its service. Its routes and
	// deployments retire then.
	retirementDate?: #Date
	// Stogas serves the provider's deployments with a customer's own credential, or with its own
	// account, which it bills the customer for. A route or a deployment can withdraw either. The
	// catalog lists what the market offers; the gateway never routes to a record that Stogas
	// serves in neither way.
	stogasByok?:    true
	stogasManaged?: true
	notes?:         #Note
	periods?:       [#Period, ...#Period]
})

// An agreement, a setting or an approval of a customer's account with the provider. It changes
// the data handling of the account's requests, such as zero data retention or a signed business
// associate agreement, or it opens deployments that the provider serves only to accounts it has
// approved, which name it in requiredAccountOptions, or both, as a program can. Records state the
// facts of an account that holds none. For a request with a credential whose account holds an
// option, each fact that the option states replaces the record's, and then each granted
// certification joins a record that still lists its -eligible entry. Two options that state one
// fact of one record share a group, so a request never has two answers for a fact. An option
// changes no upstream, price, limit or TEE fact.
#AccountOption: close({
	id: #Id
	// The provider's own name for the option.
	name: string & !=""
	// A setting with several values: an account holds one option of a group at most.
	group?: #Id
	// The provider's routes whose requests the option covers. It reaches each deployment on them
	// that requires it or whose record it changes, but one whose model or that itself answers false
	// for it in accountOptions, and one that itself leaves unknown a fact that the option states.
	// An option that changes something else on another route has an entry for each, with the same
	// ID, name and group.
	routes: [#Id, ...#Id]
	dataHandling?: close({
		storageLocation?: #StorageLocation
		// null where the provider names no end for what it keeps under the option.
		retentionDays?:     null | (int & >=0)
		trainingUse?:       bool
		zeroDataRetention?: bool
		// Every company that receives request content under the option, but for the provider's own. An
		// empty list ends the sharing that a record states.
		sharedWith?: [...#CompanyRef]
		// The certifications of a record that still cover its requests under the option.
		certifications?: [...#Certification]
	})
	// The certifications that hold once the account holds the option.
	grants?: [#GrantedCertification, ...#GrantedCertification]
})
