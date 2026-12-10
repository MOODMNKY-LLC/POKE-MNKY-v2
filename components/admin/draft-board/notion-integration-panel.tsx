"use client"

import Link from "next/link"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { ExternalLink, Eye } from "lucide-react"

const NOTION_DRAFT_BOARD_URL = "https://www.notion.so/5e58ccd73ceb44ed83de826b51cf5c36"

export function NotionIntegrationPanel() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Eye className="h-5 w-5" />
          Notion mirror (read-only)
        </CardTitle>
        <CardDescription>A copy you can look at. Changes in Notion do not reach the draft.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Edits on the Notion page stay in Notion. They do not change who can be drafted or how many points a Pokémon
          is worth. Change one Pokémon in the Draft Pool Editor, or rebuild the whole pool in Draft Pool Rules.
        </p>

        <div className="grid gap-2">
          <Button asChild variant="default" className="w-full">
            <Link href="/admin/draft-pool">Open Draft Pool Editor</Link>
          </Button>
          <Button asChild variant="outline" className="w-full">
            <Link href="/admin/draft-pool-rules">Open Draft Pool Rules</Link>
          </Button>
          <Button asChild variant="ghost" className="w-full">
            <a href={NOTION_DRAFT_BOARD_URL} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="mr-2 h-4 w-4" />
              View the Notion copy
            </a>
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
