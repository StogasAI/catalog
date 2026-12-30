package catalog

#Provider: close({
	name: string & !=""
	// The provider's public page for the platform that serves models: one that a visitor reads
	// without an account, and the platform's own address where it sells several products.
	websiteUrl: #WebsiteUrl
	aliases?:   [...#Slug]
	// The company that sells access through this provider, which gives its headquarters. It runs
	// the provider's models unless a service or a deployment names another hosting.
	companyId: #Id
	// The provider's services by ID, of which each route names its own.
	services: close({[#Id]: #Service})
	// The places where an account's resources can keep data, for providers whose accounts choose
	// one. A credential narrows the storage of the deployments that it serves to its resource's
	// place, so each place must be listed even when no deployment names it.
	accountLocations?: [#LocationId, ...#LocationId]
	// What an account with the provider can hold that changes how the provider handles its
	// requests. A credential states which ones its account holds.
	accountOptions?: [#AccountOption, ...#AccountOption]
	// The date that the provider names for ending its service. Its routes and
	// deployments retire then.
	retirementDate?: #Date
	// Stogas serves the provider's deployments with a customer's own credential, or with its own
	// account, which it bills the customer for. A route or a deployment can withdraw either. The
	// catalog lists what the market offers; the gateway never routes to a record that Stogas
	// serves in neither way.
	stogasByok?:    true
	stogasManaged?: true
	// The values of an upstream field whose deployments Stogas serves in neither way, such as the
	// Regions of a separate cloud that the gateway does not call.
	unserved?: close({
		inferenceGeo?:     [string, ...string]
		deploymentType?:   [string, ...string]
		completionWindow?: [string, ...string]
	})
	periods?: [#Period, ...#Period]
})

// What one company runs under one set of terms, such as Amazon Bedrock at AWS and Claude Platform
// beside it. An audit or an agreement covers a service, neither everything that the provider sells
// nor one API alone, so the service states what holds for all of its routes. Each route adds the
// data handling that only it has, and the build refuses a fact that both state, one that every route
// of the service states, and a service without a route.
#Service: close({
	// The company that runs the service's models, when it is not the provider's company: the company
	// whose service the provider resells, or unknown when the provider forwards requests to
	// companies that it does not name. A deployment that another company runs names it.
	hosting?: #CompanyRef
	// Facts of #RouteDataHandling, which each route is checked for once it has them all.
	dataHandling?: {...}
	// Dated changes to what the service states, which are changes to each of its routes.
	periods?: [#Period, ...#Period]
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
	// Never regions, the name under which a credential lists the Regions that its account can use.
	id: #Id & !="regions"
	// The provider's own name for the option.
	name: string & !=""
	// A setting with several values: an account holds one option of a group at most.
	group?: #Id
	// What the option covers: whole services, or some of a provider's routes. It reaches each
	// deployment on them that requires it or whose record it changes, but one whose model or that
	// itself answers false for it in accountOptions, and one that itself leaves unknown a fact that
	// the option states. An option that only opens deployments states neither, because it covers the
	// routes of those that require it. An option that changes something else on another route has an
	// entry for each, with the same ID, name and group.
	services?: [#Id, ...#Id]
	routes?:   [#Id, ...#Id]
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
