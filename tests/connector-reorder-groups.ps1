$ErrorActionPreference = 'Stop'
function Assert-ReorderGroups($Condition, [string]$Message) { if (-not $Condition) { throw $Message } }
$dashboardPath = Join-Path $PSScriptRoot '../desktop-connector/dashboard.ps1'
$source = Get-Content -LiteralPath $dashboardPath -Raw
$tokens = $null
$parseErrors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($dashboardPath, [ref]$tokens, [ref]$parseErrors)
Assert-ReorderGroups ($parseErrors.Count -eq 0) 'Dashboard parser errors'
foreach ($name in @('Resolve-ReorderGroup', 'Get-ReorderGroupList')) {
    $definition = $ast.Find({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name }, $true)
    Assert-ReorderGroups ($null -ne $definition) "$name function missing"
    Assert-ReorderGroups ($definition.Parent -eq $ast.EndBlock) "$name must be top-level"
    . ([scriptblock]::Create($definition.Extent.Text))
}
$diasysGroup = 'Diasys Diagnostic India Pvt Ltd'
$parents = @{ Sub = $diasysGroup; A = 'B'; B = 'A' }
foreach ($group in @('Sysmex', 'SYS 480', 'SYS Aurora', 'BioMerieux')) {
    Assert-ReorderGroups ((Resolve-ReorderGroup $group $parents $diasysGroup) -ceq $group) "$group did not retain its group"
}
Assert-ReorderGroups ((Resolve-ReorderGroup 'Sub' $parents $diasysGroup) -ceq $diasysGroup) 'DiaSys descendant was not grouped under DiaSys'
Assert-ReorderGroups ((Resolve-ReorderGroup '' $parents $diasysGroup) -ceq 'Uncategorised') 'Empty group was not Uncategorised'
Assert-ReorderGroups ((Resolve-ReorderGroup $null $parents $diasysGroup) -ceq 'Uncategorised') 'Null group was not Uncategorised'
Assert-ReorderGroups ((Resolve-ReorderGroup 'A' $parents $diasysGroup) -ceq 'A') 'Parent cycle did not return the original group'
Assert-ReorderGroups ((Resolve-ReorderGroup ' BioMerieux ' $parents $diasysGroup) -ceq 'BioMerieux') 'Fallback group was not trimmed'
$preferred = @($diasysGroup, 'SYS 480', 'SYS Aurora', 'Sysmex')
$rows = @(@{ group = 'BioMerieux' }, @{ group = 'Sysmex' }, @{ group = 'agappe' }, @{ group = 'BioMerieux' })
$actual = Get-ReorderGroupList $preferred $rows
$expected = $preferred + @('agappe', 'BioMerieux')
Assert-ReorderGroups ($actual -is [string[]]) 'Group list must be a string array'
Assert-ReorderGroups ($actual.Count -eq $expected.Count) 'Group list has missing or duplicate groups'
for ($i = 0; $i -lt $expected.Count; $i++) {
    Assert-ReorderGroups ($actual[$i] -ceq $expected[$i]) "Unexpected group at index $i"
}
$deduplicated = Get-ReorderGroupList ($preferred + @('sysmex')) ($rows + @(@{ group = 'BIOMERIEUX' }))
Assert-ReorderGroups (($deduplicated -join '|') -ceq ($expected -join '|')) 'Group deduplication must ignore case'
Assert-ReorderGroups (-not $source.Contains('function Resolve-TrackedGroup')) 'Old tracked-group resolver remains'
Write-Output 'PASS: connector reorder groups'
