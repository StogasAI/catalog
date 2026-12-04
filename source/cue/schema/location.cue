package catalog

// A place that data handling can name. kind says what sort of place it is. A continent, region or
// union lists every country that it covers, which says what its name means, and the build derives
// the places that contain each place from those lists. A cloud region names its provider and the
// country that it lies in.
#Location: close({
	name: string & !=""
	kind: #LocationKind
	// The build checks that a continent, region or union lists its countries and that no other
	// place does.
	countries?: [#CountryCode, ...#CountryCode]
	// The build checks that a cloud region has both and that no other place has either.
	provider?: #Id
	in?:       #CountryCode
})

// world is the one place that holds every other. A continent follows UN M.49. A region is a group
// of countries that is neither a continent nor a union, such as apac. A union is a group of
// countries under shared law, such as eu. A country is an ISO 3166-1 code and a subdivision an
// ISO 3166-2 code. A cloud region is one provider's data center region, such as
// google-cloud-asia-southeast1, whose ID is the provider's ID and then the provider's own code for
// the region.
#LocationKind: "world" | "continent" | "region" | "union" | "country" | "subdivision" | "cloud_region"
