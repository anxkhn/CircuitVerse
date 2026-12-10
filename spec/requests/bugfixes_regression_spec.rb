# frozen_string_literal: true

require "rails_helper"

RSpec.describe "API Security and Correctness Bugfix Regressions", type: :request do
  describe "Project.tagged_with visibility scoping" do
    let!(:public_project) { create(:project, project_access_type: "Public", tag_list: "alu") }
    let!(:private_project) { create(:project, project_access_type: "Private", tag_list: "alu") }

    it "does not expose private projects when filtering public projects by tag" do
      get "/api/v1/projects", params: { filter: { tag: "alu" } }
      expect(response).to have_http_status(:ok)
      ids = response.parsed_body["data"].map { |item| item["id"].to_i }
      expect(ids).to include(public_project.id)
      expect(ids).not_to include(private_project.id)
    end
  end

  describe JsonWebToken do
    it "respects explicit rememberme: false and does not mutate caller payload" do
      input = { user_id: 1, rememberme: false }
      token = JsonWebToken.encode(input)
      expect(input).to eq({ user_id: 1, rememberme: false })
      decoded = JsonWebToken.decode(token).first
      expect(decoded["rememberme"]).to be(false)
      expect(decoded["exp"]).to be_within(60).of(1.day.from_now.to_i)
    end

    it "respects explicit remember_me: false from web sign-in callers" do
      input = { user_id: 1, remember_me: false }
      token = JsonWebToken.encode(input)
      expect(input).to eq({ user_id: 1, remember_me: false })
      decoded = JsonWebToken.decode(token).first
      expect(decoded["rememberme"]).to be(false)
      expect(decoded["exp"]).to be_within(60).of(1.day.from_now.to_i)
    end
  end

  describe "Api::V1::ProjectsController#update sanitization and image guard" do
    let(:author) { create(:user, confirmed_at: Time.current) }
    let(:token) { JsonWebToken.encode(user_id: author.id, username: author.name, email: author.email) }
    let!(:project) { create(:project, author: author, name: "Original") }

    it "strips script tags from project name on PATCH /api/v1/projects/:id" do
      patch "/api/v1/projects/#{project.id}",
            headers: { "Authorization" => "Token #{token}" },
            params: { project: { name: "<script>alert(1)</script>CleanName" } }
      expect(response).to have_http_status(:accepted)
      expect(project.reload.name).to eq("alert(1)CleanName")
    end

    it "does not raise when image param is omitted or non-string on POST /api/v1/projects" do
      post "/api/v1/projects",
           headers: { "Authorization" => "Token #{token}" },
           params: { name: "NoImageCircuit", data: '{"scopes":[]}' }
      expect(response).to have_http_status(:created)

      post "/api/v1/projects",
           headers: { "Authorization" => "Token #{token}" },
           params: { name: "ArrayImageCircuit", data: '{"scopes":[]}', image: ["not-a-string"] }
      expect(response).to have_http_status(:created)
    end
  end
end
